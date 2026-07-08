# Application 1 — Products CRUD API

A small CRUD API over a `products` resource, built for the DevOps hiring task.
The business logic is intentionally trivial — the infrastructure and pipeline around it
are the point of the exercise.

> **Scope of this README:** app usage, the health contract, CI/CD pipeline, rollback
> logic, and secrets handling. Server-level infrastructure notes (Nginx reverse-proxy
> config, the open-port inventory, RDS provisioning, DB-separation rationale, IAM scoping,
> and instance sizing) belong to the overall deployment write-up and are documented
> alongside the server deliverable, not here.

## Stack

Node.js 20 · TypeScript · Express · Prisma (PostgreSQL) · Jest + supertest · Docker · Jenkins.

Prisma was chosen so Application 1 shares one ORM ecosystem with Application 2 (Multi-Auth,
which also uses Prisma) — one migration tool, one client, one mental model to operate and
explain.

## API

| Method | Path            | Description                              | Success | Errors            |
|--------|-----------------|------------------------------------------|---------|-------------------|
| GET    | `/health`       | app + DB connectivity check              | 200     | 503 (DB down)     |
| GET    | `/products`     | list all products (ordered by id)        | 200     | —                 |
| GET    | `/products/:id` | fetch one product                        | 200     | 400, 404          |
| POST   | `/products`     | create a product (validated)             | 201     | 400               |
| PUT    | `/products/:id` | update a product (validated)             | 200     | 400, 404          |
| DELETE | `/products/:id` | delete a product                         | 204     | 400, 404          |

### Product shape

```json
{ "id": 1, "name": "Widget", "price": "9.99", "quantity": 5,
  "createdAt": "2026-07-08T06:04:17.940Z", "updatedAt": "2026-07-08T06:04:17.940Z" }
```

`price` is a `Decimal(10, 2)` column and is serialized as a string by Prisma to preserve
precision.

### Validation

- `name` — required, non-empty string
- `price` — required number, `0 <= price <= 99999999.99` (the upper bound fits `Decimal(10,2)`)
- `quantity` — required integer, `>= 0`

Invalid input returns `400` with `{ "error": "<reason>" }`. A missing resource returns
`404`. Any unexpected server/DB error is caught by a global error handler and returns `500`
(it is never disguised as a `404`).

### `/health`

Runs `SELECT 1` through Prisma:

- DB reachable → `200 {"status":"healthy","db":"up"}`
- DB unreachable → `503 {"status":"unhealthy","db":"down"}`

The `503` is exactly what the Jenkins post-deploy check treats as a failed deploy — the
health contract and the pipeline are designed together (see Rollback logic below).

## Local development

Requires Docker + Docker Compose. `docker-compose.yml` brings up the API and a PostgreSQL
database with dev parity:

```bash
docker compose up --build
curl localhost:3001/health
curl -X POST localhost:3001/products \
  -H 'Content-Type: application/json' \
  -d '{"name":"Widget","price":9.99,"quantity":5}'
curl localhost:3001/products
```

The API container runs `prisma migrate deploy` on start (idempotent) before serving, so the
schema is always applied first.

If host port `5432` is already in use on your machine, pick another host port for the DB —
the app's internal connection is unaffected:

```bash
DB_HOST_PORT=5544 docker compose up --build
```

### Running tests

```bash
npm install
DATABASE_URL="postgresql://USER:PASSWORD@HOST:PORT/DB?schema=public" npm test
```

Tests use Jest + supertest and exercise the real handlers against a live PostgreSQL: full
CRUD happy paths, validation rejections, `404` on missing resources, `400` on a non-integer
id, and both `/health` branches (the unhealthy path is driven through the real handler with
a mocked Prisma failure, so the exact branch that triggers rollback is covered).

## Configuration

All configuration comes from environment variables — see [`.env.example`](.env.example):

| Variable       | Purpose                                   |
|----------------|-------------------------------------------|
| `DATABASE_URL` | PostgreSQL connection string              |
| `PORT`         | Port the API listens on (default `3001`)  |

No `.env` file and no secrets are committed. `.env` is gitignored.

## Database access

All business queries use the Prisma query API — no raw SQL. The single exception is the
`/health` liveness probe, which issues `SELECT 1` purely as a connectivity check (not data
access). That is the only raw statement in the codebase, and it is deliberate.

## CI/CD — Jenkins

The pipeline is defined in [`Jenkinsfile`](Jenkinsfile) (committed to the repo, not
configured through the Jenkins UI). Stages:

1. **Build** — `docker build -t products-api:$GIT_COMMIT .` (image tagged by commit SHA).
2. **Test** — spin up a disposable `postgres:16` container on a dedicated Docker network,
   wait for it to accept connections, then run `npm ci && prisma migrate deploy && npm test`
   against the workspace checkout (mounted into a clean `node:20-slim` container that talks
   to Postgres over that network). Tests run against the full source and dev dependencies —
   not the slim runtime image, which intentionally omits tests and TypeScript source. The
   throwaway DB and network are always torn down afterward (`post { always }`).
3. **Capture known-good** — record the image tag currently serving, so we can roll back to
   it. Empty on the very first deploy.
4. **Deploy** — stop the old container and start the new commit-tagged image, injecting
   `DATABASE_URL` at runtime.
5. **Health check** — poll `/health` and fail the build if it never becomes healthy (see
   below), which triggers the rollback.

### Rollback trigger logic

The post-deploy health check polls `GET /health`:

- **5 attempts**, **3 s** apart, **2 s** timeout per attempt (~25 s maximum window).
- An attempt is **unhealthy** if any of the following hold: the HTTP status is not `200`,
  the connection is refused / times out (curl exits non-zero → treated as status `000`), or
  the response body does not contain `"status":"healthy"`.
- If **all 5 attempts** are unhealthy, the pipeline calls `error(...)`, which fails the
  build and runs the `post { failure }` block: the new container is stopped and the
  **previous known-good image tag** is started in its place. On the first ever deploy there
  is no previous tag, so the pipeline reports that instead of rolling back to nothing.

**Why these numbers (no magic numbers):**

- **2 s timeout** comfortably exceeds a normal `SELECT 1` + HTTP round-trip (single-digit
  milliseconds), so a healthy app answers well within it; only a genuinely stuck request
  hits the limit.
- **3 s spacing** gives the container and Prisma connection pool time to warm between
  probes, so a slow cold start isn't misread as a failure.
- **5 attempts (~25 s total)** is long enough to absorb container/DB startup, but short
  enough that a truly broken deploy is caught and rolled back quickly rather than left
  serving errors.

### Secrets across build / deploy / runtime

`DATABASE_URL` (and any future app secret) is handled so it never appears in git history or
image layers:

- **Build time** — no secrets enter the image. `.env` is in `.dockerignore`, and the
  Dockerfile copies only source, `prisma/`, and `package*.json`. Nothing sensitive is baked
  into a layer.
- **Deploy time** — the value comes from the Jenkins credential store
  (`credentials('products-db-url')`). Jenkins masks it in build logs.
- **Runtime** — it is passed to the container as a process environment variable
  (`docker run -e DATABASE_URL=...`), read once at startup by Prisma.

The disposable CI test database uses an ephemeral, non-secret connection string
(`postgres:ci@.../ci_db`) that exists only for the duration of a single test run.

## Repository layout

```
src/
  index.ts            Express bootstrap (listen)
  app.ts              createApp() factory + global error handler
  db.ts               shared Prisma client
  routes/products.ts  CRUD handlers + validation + async error wrapping
  routes/health.ts    /health
prisma/
  schema.prisma       Product model
  migrations/         committed migration SQL
tests/
  products.test.ts    CRUD + validation
  health.test.ts      healthy / unhealthy paths
Dockerfile            multi-stage build
docker-compose.yml    api + postgres for local dev parity
Jenkinsfile           build → test → deploy → health-check → rollback
.env.example          placeholders only
```
