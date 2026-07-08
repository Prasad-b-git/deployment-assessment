# Application 1 — Products CRUD API — Design

**Date:** 2026-07-08
**Context:** DevOps Engineer hiring task, Application 1 (candidate-built CRUD API). The
application's business logic is deliberately trivial; the infrastructure and pipeline
around it are what is being evaluated.

## Goal

A small, working CRUD API with a real PostgreSQL dependency, a meaningful `/health`
endpoint, and a complete self-contained repository (app, migrations, tests, Dockerfile,
docker-compose, Jenkinsfile, `.env.example`) suitable for a live, production-style
deployment behind Nginx with a Jenkins CI/CD pipeline.

## Stack

- **Runtime:** Node.js + TypeScript
- **Web framework:** Express
- **ORM:** Prisma (over PostgreSQL). No raw SQL — satisfies the "ORM or query builder"
  requirement. Chosen to share one ecosystem with Application 2 (Multi-Auth), which also
  uses Prisma.
- **Tests:** Jest + supertest
- **Packaging:** Docker (multi-stage), docker-compose for local dev parity
- **Database:** external PostgreSQL — managed RDS in production, a compose service locally.
  Never a container on the app server in production.

## API surface

Single `products` resource plus the mandatory health endpoint.

| Method | Path            | Purpose                                        |
|--------|-----------------|------------------------------------------------|
| GET    | `/products`     | list all products                              |
| GET    | `/products/:id` | fetch one, 404 if missing                      |
| POST   | `/products`     | create; validates name/price/quantity          |
| PUT    | `/products/:id` | update; 404 if missing                         |
| DELETE | `/products/:id` | delete; 404 if missing                         |
| GET    | `/health`       | app + DB connectivity check                    |

### Product model

| Field      | Type      | Notes                          |
|------------|-----------|--------------------------------|
| id         | Int       | primary key, autoincrement     |
| name       | String    | required, non-empty            |
| price      | Decimal   | required, >= 0                 |
| quantity   | Int       | required, >= 0                 |
| createdAt  | DateTime  | default now()                  |
| updatedAt  | DateTime  | @updatedAt                     |

### Validation

- `name`: required, non-empty string
- `price`: required, number, `>= 0`
- `quantity`: required, integer, `>= 0`

Invalid input → `400` with a clear error body. Missing resource → `404`.

### `/health` contract (designed together with the pipeline)

Runs `SELECT 1` through Prisma.

- DB reachable → `200 {"status":"healthy","db":"up"}`
- DB unreachable → `503 {"status":"unhealthy","db":"down"}`

The `503` is exactly what makes the Jenkins post-deploy check fail and trigger rollback.

## Repository layout (Application 1's complete repo)

```
src/
  index.ts            Express bootstrap, mounts routes, starts server
  db.ts               shared Prisma client
  routes/products.ts  CRUD handlers + validation
  routes/health.ts    /health
prisma/
  schema.prisma       Product model
  migrations/         generated migration SQL (committed)
tests/
  products.test.ts    CRUD + validation (Jest + supertest)
  health.test.ts      healthy/unhealthy paths
Jenkinsfile           build -> test -> deploy -> health-check -> rollback
Dockerfile            multi-stage build
docker-compose.yml    app + postgres for local dev parity
.env.example          DATABASE_URL, PORT (placeholders only, no real secrets)
.gitignore
.dockerignore
README.md             stub now; full decision notes added with infra work later
```

## Jenkinsfile pipeline (the graded part)

- **build** — `docker build -t products-api:$GIT_COMMIT .`
- **test** — run Jest inside a throwaway container against a disposable Postgres, with
  migrations applied first
- **deploy** — `prisma migrate deploy`, then start the new image on the server tagged by
  commit SHA
- **health-check** — poll `/health` with explicit, documented retry/timeout values
- **rollback** — if the health check never returns 200, stop the new container and restart
  the previous known-good image tag

### Rollback trigger logic (precise — no magic numbers)

- Health check: up to **5 attempts, 3s apart, 2s timeout each** (~25s max window).
- **Unhealthy** = any of: non-200 HTTP status, connection refused, or a response body where
  `status != "healthy"`.
- All 5 attempts failing → rollback to previous image tag.

These constants are justified in the README: 2s timeout comfortably exceeds normal
`SELECT 1` + HTTP round-trip; 3s spacing allows the container/DB pool to warm; 5 attempts
(~25s) covers container start without masking a genuinely broken deploy.

## Secrets handling

- `DATABASE_URL` never in git, never baked into the image — injected at runtime via env var
  (Jenkins credentials -> `docker run -e`).
- `.env.example` holds placeholders only.
- `.gitignore` blocks `.env`.
- Build time: no secrets in image layers. Deploy time: Jenkins credential store. Runtime:
  process environment only.

## Testing

Jest + supertest:

- CRUD happy paths (create/read/update/delete)
- Validation rejections (400s)
- 404 on missing id
- Both `/health` branches: DB up = 200, DB down = 503 (by pointing at a dead connection)

## Out of scope for this build

Nginx config, RDS provisioning, IAM policy, the Multi-Auth pipeline, and the full README
decision notes are separate deliverables handled outside Application 1's app build. The
README here starts as a stub and is completed alongside the infrastructure work.
