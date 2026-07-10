# Deployment Write-Up — Server, Nginx, Database, CI/CD

This document covers everything that isn't specific to a single app's business logic:
server topology, Nginx configuration, database strategy, instance sizing, and the
reasoning behind each infrastructure decision. App-specific details (endpoints, stack,
local dev) live in each app's own `README.md` — this doc is the one referenced from both.

---

## 1. Architecture Overview

Both applications, Nginx, and Jenkins run on a single EC2 instance. The database layer
is a separate managed RDS instance. This is one server hosting two independently
deployed apps behind one reverse proxy, with CI/CD driven by two Jenkins pipeline jobs
on the same Jenkins install.

```
                                   Internet
                                      │
                                      ▼
                         ┌────────────────────────┐
                         │   Nginx :80            │
                         │   (reverse proxy)      │
                         └───────────┬────────────┘
                    Host: prasad.ignorelist.com │ Host: prasad-1.ignorelist.com
                                      │            │
                    ┌─────────────────┘            └─────────────────┐
                    ▼                                                ▼
        ┌───────────────────────┐                      ┌───────────────────────┐
        │ App 1: products-api   │                      │ App 2: multi-auth     │
        │ Docker container      │                      │ PM2 process (Node)    │
        │ :3001                 │                      │ :5000                 │
        └───────────┬───────────┘                      └───────────┬───────────┘
                    │                                                │
                    └───────────────────┐          ┌──────────────────┘
                                          ▼          ▼
                                ┌──────────────────────────┐
                                │   RDS PostgreSQL          │
                                │   database-1 (single      │
                                │   instance, 2 databases)  │
                                │   • products_db (owner:   │
                                │     productsapp)          │
                                │   • auth_service (owner:  │
                                │     authapp)              │
                                └──────────────────────────┘

        ┌───────────────────────┐
        │ Jenkins :8080         │  ← builds/deploys both apps via separate
        │ (products-api job,    │    pipeline jobs, each with its own
        │  multi-auth job)      │    Jenkins credentials
        └───────────────────────┘
```

**Why one server for both apps:** the task scope is two small services, not two
independently-scaled production systems. Co-locating them keeps operational surface
(one Nginx config, one Jenkins, one set of OS patches) small, at the cost of the two
apps sharing CPU/RAM headroom — acceptable at this scale, called out explicitly rather
than left implicit (see §5, instance sizing).

---

## 2. Nginx — Reverse Proxy Design

**How Nginx decides which app to route to:** each app has its own Nginx server block
in `/etc/nginx/sites-available/`, symlinked into `sites-enabled/`. Nginx matches the
incoming request's `Host` header against each block's `server_name` directive and
routes to that block's `proxy_pass` target. This is standard name-based virtual
hosting — no path-based routing, no shared server block.

`/etc/nginx/sites-available/prasad.ignorelist.com` (App 1), as it stands after
enabling TLS (see **SSL / Let's Encrypt** below):
```nginx
server {
    server_name prasad.ignorelist.com;

    location / {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    listen 443 ssl; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/prasad.ignorelist.com/fullchain.pem; # managed by Certbot
    ssl_certificate_key /etc/letsencrypt/live/prasad.ignorelist.com/privkey.pem; # managed by Certbot
    include /etc/letsencrypt/options-ssl-nginx.conf; # managed by Certbot
    ssl_dhparam /etc/letsencrypt/ssl-dhparams.pem; # managed by Certbot
}
server {
    if ($host = prasad.ignorelist.com) {
        return 301 https://$host$request_uri;
    } # managed by Certbot

    listen 80;
    server_name prasad.ignorelist.com;
    return 404; # managed by Certbot
}
```

`/etc/nginx/sites-available/prasad-1.ignorelist.com` (App 2) is identical except
`server_name prasad-1.ignorelist.com`, `proxy_pass http://127.0.0.1:5000`, and its own
cert paths under `/etc/letsencrypt/live/prasad-1.ignorelist.com/` — actually the same
physical cert (see below, it's one SAN certificate covering both names).

Both files are plain, version-controllable config on disk in
`/etc/nginx/sites-available/`, applied via `nginx -t` (syntax check) then
`systemctl reload nginx` (zero-downtime reload) — including the certbot-managed
blocks above, which were written by `certbot --nginx`, not typed ad hoc, and remain
plain files like everything else.

### SSL / Let's Encrypt

Both domains are served over HTTPS via a single Let's Encrypt certificate (SAN cert
covering `prasad.ignorelist.com` and `prasad-1.ignorelist.com`), issued and installed
with `certbot --nginx --redirect`:

- **Why one cert for both domains** rather than two: same issuer, same renewal
  schedule, one fewer moving part to track — there's no isolation benefit to separate
  certs when both domains terminate TLS on the same Nginx instance.
- **HTTP → HTTPS redirect** is enforced (`return 301 https://$host$request_uri`) —
  plain `:80` requests are never proxied to the app, only redirected.
- **Auto-renewal** via the `certbot.timer` systemd unit (runs twice daily; Let's
  Encrypt certs are valid 90 days, so this leaves wide margin). No manual renewal
  step required.
- **Not yet done** (see the production-Nginx-hardening bonus): HSTS and other
  security headers, a pinned modern-cipher-only TLS policy (currently using certbot's
  default `options-ssl-nginx.conf`, which is reasonable but not hand-audited),
  gzip, and rate limiting. A basic `proxy_pass` block behind TLS is what's live today
  — the hardening pass is a documented next step, not silently assumed done.

**Non-obvious decisions:**

- **Port allocation.** App 1 runs in Docker and is published on host port `3001`
  (`-p 3001:3001`); App 2 runs under PM2 as a plain Node process bound directly to
  `5000` (its own configured `PORT`). These two ports were picked simply to not
  collide with each other, with Nginx (`80`), or Jenkins (`8080`). There's no deeper
  scheme — with only two apps, arbitrary distinct ports are sufficient; a larger
  fleet would warrant a documented port-allocation range instead.
- **No `upstream {}` block.** Each app currently has exactly one running instance, so
  `proxy_pass` points directly at `127.0.0.1:<port>` rather than through a named
  upstream with a load-balancing method. If either app were horizontally scaled (e.g.
  multiple PM2 instances or multiple containers), the right change is introducing an
  `upstream` block with multiple `server` entries — deliberately not done now since
  there is nothing to balance across yet, and an empty abstraction would just be
  noise.
- **Preventing the two apps from interfering with each other** happens at three
  layers, not just Nginx:
  1. **Nginx layer** — distinct `server_name` + distinct `proxy_pass` port means a
     request for one domain can never reach the other app's process.
  2. **Process/runtime layer** — App 1 is fully containerized (its own filesystem,
     env, process namespace via Docker); App 2 is a separate PM2-managed OS process
     with its own `.env`. Neither can read the other's environment variables,
     filesystem, or in-memory state.
  3. **Data layer** — separate database, separate least-privileged DB role per app
     (§3) — even a bug in one app's queries cannot reach the other's data, because the
     Postgres role literally lacks permission to.

**Known gap (not yet closed):** App 1's `3001` and App 2's `5000` (and, until
recently, the old local DB container's `5545`) are currently bound to `0.0.0.0`,
meaning they're technically reachable directly, bypassing Nginx, if the security
group allows it. The intent is Nginx-only ingress on `80`/`443`; the remaining work is
either rebinding those to `127.0.0.1` or blocking them at the AWS security-group level
so Nginx is the sole public entry point for application traffic. Tracked in §4.

---

## 3. Database Strategy

**Decision: one shared RDS PostgreSQL instance (`database-1`), two databases**
(`products_db` for App 1, `auth_service` for App 2), each owned by its own
least-privileged role (`productsapp`, `authapp`) that can only connect to and create
objects in its own database.

**Trade-offs considered:**

| | Two separate RDS instances | One RDS instance, two databases (chosen) |
|---|---|---|
| **Cost** | 2x instance cost, 2x storage baseline | Single instance cost — no idle capacity duplicated for two low-traffic services |
| **Isolation** | Full — separate compute, separate failure domain | Logical isolation via separate databases + roles; no cross-database queries possible; but shares the same underlying instance |
| **Connection limits** | Each app gets the full connection budget of its own instance | Shared `max_connections` pool across both apps — a connection leak in one app could theoretically pressure the other's budget |
| **Failover / maintenance** | Independent — one app's maintenance window doesn't affect the other | Shared — a failover or patching event on `database-1` affects both apps simultaneously |
| **Operational overhead** | 2x things to patch, monitor, back up, size | One instance to operate |

**Why the shared instance:** at this task's scale — two small services, not
independently-scaled production systems with different SLAs — the isolation gained
from two RDS instances doesn't justify doubling the cost and operational surface.
Database- and role-level separation (not just separate schemas in one database)
already gets most of the practical benefit: neither app's Postgres role can see,
query, or migrate the other's tables. The two accepted trade-offs — shared connection
budget and shared failover/maintenance windows — are the parts of "isolation" this
setup deliberately gives up, and are written down here rather than glossed over.

**How apps connect:** each app's `DATABASE_URL` (injected only via Jenkins
credentials, never committed — see §7) points at the same RDS host, different
database name, different role/password. App 1 (Prisma's native Postgres driver) uses
`?sslmode=require` directly in the connection string. App 2 (raw `pg` driver via
Prisma's `@prisma/adapter-pg`) instead controls TLS via its own `DB_SSL=true` env var,
because newer `pg` versions treat `sslmode=require` in the URL as full certificate
verification and fail without a bundled CA — App 2's `db.js` instead sets
`ssl: { rejectUnauthorized: false }` when `DB_SSL=true`. This is an accepted trade-off:
the connection is encrypted but not certificate-validated (no CA bundle wired into the
app), which is weaker than App 1's `verify-full`-equivalent behavior. Documented here
rather than silently left inconsistent — closing this gap would mean bundling
`global-bundle.pem` into App 2's deploy and passing it as `ssl.ca`.

---

## 4. Open Port Inventory & Justification

| Port | Service | Justification | Status |
|---|---|---|---|
| 22/tcp | SSH | Administrative access to the instance | ⚠️ Currently open to `0.0.0.0/0` — **must be restricted** to a specific admin IP/CIDR via the EC2 security group. Not yet done. |
| 80/tcp | Nginx | Redirect-only (`301` → HTTPS) for both apps; no longer serves plaintext app traffic | ✅ Intended and correct |
| 443/tcp | Nginx (TLS) | Single public HTTPS entry point for both apps, routes by `Host` header; Let's Encrypt cert via Certbot | ✅ Intended and correct |
| 8080/tcp | Jenkins UI | CI/CD console; needed for admin and the read-only reviewer account | ⚠️ Should be restricted to admin/reviewer IPs at the security-group level, same as SSH. Not yet done. |
| 3001/tcp | products-api (Docker-published) | Only meant to be reached via Nginx's `proxy_pass` | ⚠️ Currently bound to `0.0.0.0`, directly reachable bypassing Nginx. Should be rebound to `127.0.0.1` or blocked at the security group. |
| 5000/tcp | multi-auth (PM2) | Same intent as above — Nginx-only | ⚠️ Same gap as 3001. |
| 5545/tcp | local `auth-db` Postgres container | Was the temporary local database for App 2 before the RDS migration | 🔴 **Now dead weight** — App 2 has moved to RDS (§3); this raw Postgres port has no remaining purpose and should be closed/unpublished. |

Not listed because not host-exposed: the local `products-db` container's `5432` was
never published to the host (only reachable over the internal Docker network) — this
was done correctly from the start. RDS's `5432` is not a port on *this* host; it's a
separate AWS-managed instance whose access is controlled by its own security group
(currently allows this EC2 instance's IP — should be scoped to the EC2 instance's
security-group ID rather than a raw IP/CIDR for tighter coupling to the actual trust
boundary).

**Outstanding work, in priority order:** (1) restrict SSH, (2) restrict Jenkins UI,
(3) close/unpublish 5545 now that RDS is live, (4) stop publishing 3001/5000 on
`0.0.0.0`.

---

## 5. Instance Sizing Rationale

EC2 instance: **`c7i-flex.large`** (2 vCPU, ~4 GiB RAM), region `ap-south-1`.

This single instance hosts: Nginx, the Jenkins controller (JVM), App 1's Docker
runtime (including transient `docker build` CPU/memory spikes during CI), and App 2's
PM2-managed Node process. Observed steady-state usage is roughly 1.7 GiB of 3.7 GiB
RAM (~44%) with both apps deployed and Jenkins idle — the two application processes
themselves are lightweight (each ~50–80 MB resident per `pm2`/`docker stats`), so the
majority of headroom is reserved for Jenkins' JVM heap and the transient cost of
`docker build` / `npm install` during a CI run.

2 vCPUs is adequate because: neither app is CPU-bound (a CRUD API and a JWT
auth service doing RSA/JWE operations are both light per-request), and this single
Jenkins instance runs pipeline stages sequentially rather than executing multiple
builds concurrently, so CI CPU demand doesn't stack with itself. The database layer is
entirely offloaded to RDS, so this instance's sizing is purely for app runtime + CI,
not query/storage load.

**Next scaling step, if needed:** vertical (e.g. `c7i-flex.xlarge`) before considering
splitting Jenkins onto its own host — at two low-traffic apps and one CI pipeline
running at a time, there's no current signal that justifies that split.

---

## 6. Rollback Trigger Logic

Both Jenkinsfiles define "unhealthy" precisely, not via an unexplained magic number:

- **Retries:** 5 attempts
- **Delay between attempts:** 3 seconds
- **Per-attempt timeout:** 2 seconds
- Worst case before declaring failure: ~5×2s (timeouts) + 4×3s (sleeps) ≈ 22 seconds —
  enough for a Node process to finish booting (DB pool init, route registration)
  without letting a genuinely broken deploy stall the pipeline for minutes.

**What counts as unhealthy:**
- App 1: any non-200 HTTP status from `GET /health`, **or** a response body that
  doesn't match the expected `{"status":"healthy","db":"up"}` shape. A connection
  refusal/timeout surfaces as curl exit code `000` (handled explicitly, not silently
  swallowed).
- App 2: any non-200 HTTP status from `GET /`, **or** a body that doesn't contain
  `"status":true`. Same `000` handling for connection failures.

**On failure:** each Jenkinsfile's `post { failure { ... } }` block reads a
known-good marker persisted **outside** the Jenkins workspace (so a bad checkout can't
clobber it), and only attempts rollback if that marker is non-empty and different from
the commit that just failed — a first-ever deploy correctly logs "nothing to roll back
to" instead of erroring. Rollback re-checks out (App 1: previous image tag; App 2:
previous commit, `git checkout -f` + reinstall) and re-runs the **same** health-check
loop against the restored version. If the rollback itself doesn't pass health, this is
logged as a warning for manual intervention rather than looping indefinitely or
falsely reporting success.

---

## 7. Secrets Across Stages

| Stage | App 1 (products-api) | App 2 (multi-auth) |
|---|---|---|
| **Build** | No secrets needed — `docker build` only compiles/installs deps | No secrets needed — `npm install` / `prisma generate` only |
| **Test** | Throwaway, non-production CI Postgres credentials on a temporary Docker network, torn down after the stage | N/A (no separate test DB stage in this pipeline) |
| **Deploy** | `DATABASE_URL` pulled from the Jenkins credential `products-db-url`, passed as a `docker run -e` variable — never written to a file in the image or repo | 5 credentials (`multiauth-db-url`, `multiauth-jwt-private`, `multiauth-jwt-public`, `multiauth-hrm-secret`, `multiauth-crm-secret`) pulled from the Jenkins credential store via the pipeline's `environment {}` block |
| **Runtime** | Lives only in the running container's environment (`docker inspect` shows it, but it's not on disk in the repo or image layers) | Written fresh to `.env` on every deploy (`umask 177`, mode 600, gitignored), loaded by `dotenv` at PM2 process start; regenerated every deploy so a credential rotation takes effect on the next build |

**Verification, not assumption:** both repos' full `git log -p --all` history was
scanned for credential-shaped strings. The only matches are `.env.example`
placeholders (`USER:PASSWORD@HOST`) and throwaway local/CI dev passwords
(`postgres:dev`, `postgres:ci`) used in local documentation snippets — never a real
production secret. Both `.gitignore`s exclude `.env`/`.env.*` (keeping
`.env.example`) and, for App 2, the `keys/` directory (RSA JWT keys). The RDS master
password and each app's per-database role password are known only interactively and
to the Jenkins credential store — neither is ever written into either repo's tracked
tree.

**A pipeline gotcha worth recording:** `pm2 reload <app> --update-env` does **not**
reliably pick up a changed `.env` value if that variable was already present in PM2's
previously-saved process environment — `dotenv` only injects variables that aren't
already set, so a stale value can persist across reloads. This was hit directly
during the migration to RDS (a `DB_SSL` flip wasn't picked up by `--update-env` and
required a full `pm2 delete` + `pm2 start` instead). Recorded here as a known
limitation of the current PM2 approach rather than something to rediscover later.

---

## 8. IAM Scoping

**Status: not yet implemented — outstanding item, documented rather than silently
skipped.**

Plan for the reviewer's read-only credentials: a single IAM user with an **inline,
least-privilege policy** — not the AWS-managed `ReadOnlyAccess` policy, which grants
read access to every service in the account (S3 bucket contents/listings, Lambda
source metadata, Secrets Manager secret *names*, etc.) far beyond what's needed to
verify this task's infrastructure. Each permission in the intended policy should map
to something the reviewer actually needs to check:

- `ec2:DescribeInstances`, `ec2:DescribeSecurityGroups` — verify instance type/sizing
  and confirm SSH/Jenkins port restrictions are actually in place
- `rds:DescribeDBInstances` — verify the RDS engine/instance class and that it isn't
  publicly accessible
- Nothing broader (no S3, no IAM write, no Lambda, no other service) — a reviewer
  auditing "did they size and secure this correctly" doesn't need visibility into
  unrelated account resources.

Attaching the broad managed `ReadOnlyAccess` policy would be the easy path but is
called out here as a trade-off that wasn't taken deliberately, not presented as if it
were the final answer.

---

## 9. Current Known Gaps (self-reported, not hidden)

- SSH (22) and Jenkins UI (8080) are open to `0.0.0.0/0` — need restricting to a
  specific IP/CIDR at the security-group level.
- App/DB ports (3001, 5000, 5545) are directly reachable on `0.0.0.0`, bypassing
  Nginx — 5545 in particular is a dead local Postgres port now that App 2 is on RDS.
- IAM read-only user/policy for the reviewer (§8) has not been created yet.
- App 2's SSL to RDS is encrypted but not certificate-validated (§3) — no CA bundle
  wired into the app's `pg` config.
- Public HTTPS (§2) is live via Let's Encrypt/Certbot with auto-renewal, but the rest
  of the "production Nginx hardening" bonus — HSTS/security headers, a hand-audited
  cipher policy, gzip, rate limiting — is not done yet; currently running on
  Certbot's default SSL options, not a hardened custom policy.
- ~~This repository's default branch history should be double-checked~~ — resolved:
  `main` and `master` were merged so both now carry the full incremental commit
  history; no longer a gap.
