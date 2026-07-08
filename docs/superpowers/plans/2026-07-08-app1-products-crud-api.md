# Application 1 — Products CRUD API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a complete, self-contained CRUD API repository (Products resource) with a real PostgreSQL dependency, a DB-aware `/health` endpoint, tests, Docker packaging, and a Jenkins pipeline with health-check-driven rollback.

**Architecture:** Stateless Express + TypeScript HTTP service using Prisma over PostgreSQL. Postgres is external (compose service locally, RDS in prod). The Jenkinsfile builds a commit-tagged Docker image, tests it against a disposable Postgres, deploys it, polls `/health`, and rolls back to the previous image tag on failure.

**Tech Stack:** Node.js 20, TypeScript, Express 4, Prisma 5, Jest + supertest, Docker (multi-stage), docker-compose v2, Jenkins declarative pipeline.

---

## File Structure

```
package.json            scripts, deps
tsconfig.json           TS config
jest.config.js          Jest + ts-jest
src/
  db.ts                 shared PrismaClient singleton
  app.ts                Express app factory (no listen) — testable
  index.ts              bootstraps app.ts, calls listen()
  routes/products.ts    CRUD router + validation
  routes/health.ts      /health router
prisma/
  schema.prisma         Product model + datasource
  migrations/           committed migration SQL
tests/
  products.test.ts      CRUD + validation
  health.test.ts        healthy / unhealthy paths
Dockerfile              multi-stage build
docker-compose.yml      app + postgres
.env.example            placeholders only
.dockerignore
.gitignore              (already exists — extend)
README.md               stub
```

`app.ts` is split from `index.ts` so tests can import the Express app with supertest without opening a port.

---

## Task 1: Project scaffolding & dependencies

**Files:**
- Create: `package.json`, `tsconfig.json`, `.dockerignore`
- Modify: `.gitignore`

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "products-crud-api",
  "version": "1.0.0",
  "description": "Application 1 - Products CRUD API",
  "main": "dist/index.js",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "ts-node src/index.ts",
    "test": "jest --runInBand --forceExit",
    "prisma:generate": "prisma generate",
    "prisma:migrate:deploy": "prisma migrate deploy",
    "prisma:migrate:dev": "prisma migrate dev"
  },
  "dependencies": {
    "@prisma/client": "^5.22.0",
    "express": "^4.21.2"
  },
  "devDependencies": {
    "@types/express": "^4.17.21",
    "@types/jest": "^29.5.14",
    "@types/node": "^20.19.0",
    "@types/supertest": "^6.0.2",
    "jest": "^29.7.0",
    "prisma": "^5.22.0",
    "supertest": "^7.0.0",
    "ts-jest": "^29.2.5",
    "ts-node": "^10.9.2",
    "typescript": "^5.7.2"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2021",
    "module": "commonjs",
    "moduleResolution": "node",
    "outDir": "./dist",
    "rootDir": "./src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist", "tests"]
}
```

- [ ] **Step 3: Create `.dockerignore`**

```
node_modules
dist
npm-debug.log
.env
.git
tests
docs
*.pdf
```

- [ ] **Step 4: Extend `.gitignore`** (ensure these lines are present)

```
node_modules/
dist/
.env
*.pdf
coverage/
```

- [ ] **Step 5: Install deps**

Run: `npm install`
Expected: `node_modules/` created, `package-lock.json` written, no errors.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.json .dockerignore .gitignore
git commit -m "chore: scaffold Node/TypeScript project with Prisma and Jest"
```

---

## Task 2: Prisma schema & Product model

**Files:**
- Create: `prisma/schema.prisma`, `.env.example`

- [ ] **Step 1: Create `prisma/schema.prisma`**

```prisma
generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model Product {
  id        Int      @id @default(autoincrement())
  name      String
  price     Decimal  @db.Decimal(10, 2)
  quantity  Int
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
}
```

- [ ] **Step 2: Create `.env.example`** (placeholders only — never real values)

```
# PostgreSQL connection string. Supplied at runtime via env var / Jenkins credentials.
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/products_db?schema=public"

# Port the API listens on
PORT=3001
```

- [ ] **Step 3: Generate the migration against a local throwaway Postgres**

Run:
```bash
docker run -d --name pg-tmp -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=products_db -p 5433:5432 postgres:16
export DATABASE_URL="postgresql://postgres:dev@localhost:5433/products_db?schema=public"
npx prisma migrate dev --name init_product
```
Expected: `prisma/migrations/<timestamp>_init_product/migration.sql` created; Prisma client generated.

- [ ] **Step 4: Verify the migration SQL exists**

Run: `ls prisma/migrations/*/migration.sql`
Expected: one path printed.

- [ ] **Step 5: Commit**

```bash
git add prisma/schema.prisma prisma/migrations .env.example
git commit -m "feat: add Product model and initial Prisma migration"
```

---

## Task 3: Shared Prisma client & Express app factory

**Files:**
- Create: `src/db.ts`, `src/app.ts`, `src/index.ts`

- [ ] **Step 1: Create `src/db.ts`**

```typescript
import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();
```

- [ ] **Step 2: Create `src/app.ts`** (app factory, no `listen`)

```typescript
import express, { Express } from "express";
import { productsRouter } from "./routes/products";
import { healthRouter } from "./routes/health";

export function createApp(): Express {
  const app = express();
  app.use(express.json());
  app.use("/health", healthRouter);
  app.use("/products", productsRouter);
  return app;
}
```

- [ ] **Step 3: Create `src/index.ts`** (bootstrap)

```typescript
import { createApp } from "./app";

const port = Number(process.env.PORT) || 3001;
const app = createApp();

app.listen(port, () => {
  console.log(`Products API listening on port ${port}`);
});
```

- [ ] **Step 4: Commit** (routes come next; this will not compile standalone yet — commit after Task 4 test passes instead)

Skip commit here; proceed to Task 4. (Routes are imported above and created next.)

---

## Task 4: Health route (TDD)

**Files:**
- Create: `src/routes/health.ts`, `tests/health.test.ts`, `jest.config.js`

- [ ] **Step 1: Create `jest.config.js`**

```javascript
module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  testMatch: ["**/tests/**/*.test.ts"],
};
```

- [ ] **Step 2: Write the failing test `tests/health.test.ts`**

```typescript
import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/db";

const app = createApp();

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /health", () => {
  it("returns 200 healthy when the DB is reachable", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("healthy");
    expect(res.body.db).toBe("up");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `DATABASE_URL="postgresql://postgres:dev@localhost:5433/products_db?schema=public" npx jest tests/health.test.ts`
Expected: FAIL — `Cannot find module './routes/health'` (route not created yet).

- [ ] **Step 4: Implement `src/routes/health.ts`**

```typescript
import { Router } from "express";
import { prisma } from "../db";

export const healthRouter = Router();

healthRouter.get("/", async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: "healthy", db: "up" });
  } catch {
    res.status(503).json({ status: "unhealthy", db: "down" });
  }
});
```

Note: `$queryRaw`SELECT 1`` is the one raw statement in the app — a liveness probe, not business data access. It is documented as such in the README (business logic uses the Prisma query API).

- [ ] **Step 5: Add the unhealthy-path test to `tests/health.test.ts`**

Append inside the `describe` block:

```typescript
  it("returns 503 unhealthy when the DB is unreachable", async () => {
    const { PrismaClient } = require("@prisma/client");
    const deadPrisma = new PrismaClient({
      datasources: { db: { url: "postgresql://none:none@127.0.0.1:1/none" } },
    });
    // Build an app whose health route uses the dead client
    const express = require("express");
    const { Router } = express;
    const app2 = express();
    const r = Router();
    r.get("/", async (_req: any, res: any) => {
      try {
        await deadPrisma.$queryRaw`SELECT 1`;
        res.status(200).json({ status: "healthy", db: "up" });
      } catch {
        res.status(503).json({ status: "unhealthy", db: "down" });
      }
    });
    app2.use("/health", r);

    const res = await request(app2).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("unhealthy");
    expect(res.body.db).toBe("down");
    await deadPrisma.$disconnect();
  });
```

- [ ] **Step 6: Run tests to verify both pass**

Run: `DATABASE_URL="postgresql://postgres:dev@localhost:5433/products_db?schema=public" npx jest tests/health.test.ts`
Expected: PASS (2 tests). The unhealthy test may log a connection error — that is expected.

- [ ] **Step 7: Commit**

```bash
git add src/db.ts src/app.ts src/index.ts src/routes/health.ts tests/health.test.ts jest.config.js
git commit -m "feat: add /health endpoint with DB connectivity check"
```

---

## Task 5: Products CRUD route (TDD)

**Files:**
- Create: `src/routes/products.ts`, `tests/products.test.ts`

- [ ] **Step 1: Write the failing test `tests/products.test.ts`**

```typescript
import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/db";

const app = createApp();

beforeEach(async () => {
  await prisma.product.deleteMany();
});

afterAll(async () => {
  await prisma.product.deleteMany();
  await prisma.$disconnect();
});

describe("Products CRUD", () => {
  it("creates a product", async () => {
    const res = await request(app)
      .post("/products")
      .send({ name: "Widget", price: 9.99, quantity: 5 });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.name).toBe("Widget");
  });

  it("rejects invalid input with 400", async () => {
    const res = await request(app)
      .post("/products")
      .send({ name: "", price: -1, quantity: 2 });
    expect(res.status).toBe(400);
  });

  it("lists products", async () => {
    await request(app).post("/products").send({ name: "A", price: 1, quantity: 1 });
    const res = await request(app).get("/products");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBe(1);
  });

  it("fetches one product, 404 when missing", async () => {
    const created = await request(app)
      .post("/products")
      .send({ name: "B", price: 2, quantity: 2 });
    const ok = await request(app).get(`/products/${created.body.id}`);
    expect(ok.status).toBe(200);
    const missing = await request(app).get("/products/999999");
    expect(missing.status).toBe(404);
  });

  it("updates a product", async () => {
    const created = await request(app)
      .post("/products")
      .send({ name: "C", price: 3, quantity: 3 });
    const res = await request(app)
      .put(`/products/${created.body.id}`)
      .send({ name: "C2", price: 4, quantity: 4 });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("C2");
    expect(Number(res.body.price)).toBe(4);
  });

  it("deletes a product, 404 when missing", async () => {
    const created = await request(app)
      .post("/products")
      .send({ name: "D", price: 5, quantity: 5 });
    const del = await request(app).delete(`/products/${created.body.id}`);
    expect(del.status).toBe(204);
    const again = await request(app).delete(`/products/${created.body.id}`);
    expect(again.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `DATABASE_URL="postgresql://postgres:dev@localhost:5433/products_db?schema=public" npx jest tests/products.test.ts`
Expected: FAIL — `Cannot find module './routes/products'`.

- [ ] **Step 3: Implement `src/routes/products.ts`**

```typescript
import { Router } from "express";
import { prisma } from "../db";

export const productsRouter = Router();

interface ProductInput {
  name: string;
  price: number;
  quantity: number;
}

function validate(body: any): { ok: true; value: ProductInput } | { ok: false; error: string } {
  if (typeof body?.name !== "string" || body.name.trim() === "") {
    return { ok: false, error: "name is required and must be a non-empty string" };
  }
  if (typeof body?.price !== "number" || Number.isNaN(body.price) || body.price < 0) {
    return { ok: false, error: "price is required and must be a number >= 0" };
  }
  if (!Number.isInteger(body?.quantity) || body.quantity < 0) {
    return { ok: false, error: "quantity is required and must be an integer >= 0" };
  }
  return { ok: true, value: { name: body.name, price: body.price, quantity: body.quantity } };
}

productsRouter.get("/", async (_req, res) => {
  const products = await prisma.product.findMany({ orderBy: { id: "asc" } });
  res.json(products);
});

productsRouter.get("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
  const product = await prisma.product.findUnique({ where: { id } });
  if (!product) return res.status(404).json({ error: "product not found" });
  res.json(product);
});

productsRouter.post("/", async (req, res) => {
  const result = validate(req.body);
  if (!result.ok) return res.status(400).json({ error: result.error });
  const created = await prisma.product.create({ data: result.value });
  res.status(201).json(created);
});

productsRouter.put("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
  const result = validate(req.body);
  if (!result.ok) return res.status(400).json({ error: result.error });
  try {
    const updated = await prisma.product.update({ where: { id }, data: result.value });
    res.json(updated);
  } catch {
    res.status(404).json({ error: "product not found" });
  }
});

productsRouter.delete("/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
  try {
    await prisma.product.delete({ where: { id } });
    res.status(204).send();
  } catch {
    res.status(404).json({ error: "product not found" });
  }
});
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `DATABASE_URL="postgresql://postgres:dev@localhost:5433/products_db?schema=public" npx jest tests/products.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Run the full suite**

Run: `DATABASE_URL="postgresql://postgres:dev@localhost:5433/products_db?schema=public" npx jest`
Expected: PASS (all tests, both files).

- [ ] **Step 6: Commit**

```bash
git add src/routes/products.ts tests/products.test.ts
git commit -m "feat: add Products CRUD endpoints with validation"
```

---

## Task 6: Dockerfile & docker-compose

**Files:**
- Create: `Dockerfile`, `docker-compose.yml`

- [ ] **Step 1: Create `Dockerfile`** (multi-stage)

```dockerfile
# ---- build stage ----
FROM node:20-slim AS build
WORKDIR /app
RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci
COPY prisma ./prisma
RUN npx prisma generate
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime stage ----
FROM node:20-slim AS runtime
WORKDIR /app
RUN apt-get update -y && apt-get install -y openssl curl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY prisma ./prisma
RUN npx prisma generate
COPY --from=build /app/dist ./dist
EXPOSE 3001
# migrate then start — safe because migrate deploy is idempotent
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
```

`curl` is installed in the runtime image so the Jenkins health check and Docker HEALTHCHECK can probe `/health`.

- [ ] **Step 2: Create `docker-compose.yml`**

```yaml
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_USER: ${POSTGRES_USER:-postgres}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-dev}
      POSTGRES_DB: ${POSTGRES_DB:-products_db}
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-postgres}"]
      interval: 5s
      timeout: 3s
      retries: 5

  api:
    build: .
    environment:
      DATABASE_URL: "postgresql://${POSTGRES_USER:-postgres}:${POSTGRES_PASSWORD:-dev}@db:5432/${POSTGRES_DB:-products_db}?schema=public"
      PORT: 3001
    ports:
      - "3001:3001"
    depends_on:
      db:
        condition: service_healthy

volumes:
  pgdata:
```

- [ ] **Step 3: Build and bring up the stack**

Run: `docker compose up --build -d`
Expected: `db` and `api` containers start; api becomes reachable.

- [ ] **Step 4: Verify /health and a real read/write end-to-end**

Run:
```bash
sleep 8
curl -s localhost:3001/health
curl -s -X POST localhost:3001/products -H 'Content-Type: application/json' -d '{"name":"Widget","price":9.99,"quantity":5}'
curl -s localhost:3001/products
```
Expected: health returns `{"status":"healthy","db":"up"}`; POST returns a product with an id; GET lists it.

- [ ] **Step 5: Tear down**

Run: `docker compose down -v`

- [ ] **Step 6: Commit**

```bash
git add Dockerfile docker-compose.yml
git commit -m "feat: add multi-stage Dockerfile and docker-compose for dev parity"
```

---

## Task 7: Jenkinsfile (build → test → deploy → health-check → rollback)

**Files:**
- Create: `Jenkinsfile`

- [ ] **Step 1: Create `Jenkinsfile`**

```groovy
pipeline {
  agent any

  environment {
    IMAGE          = "products-api"
    TAG            = "${env.GIT_COMMIT}"
    CONTAINER      = "products-api"
    APP_PORT       = "3001"
    HEALTH_URL     = "http://localhost:3001/health"
    // Rollback trigger constants (documented in README):
    HEALTH_RETRIES = "5"   // attempts
    HEALTH_DELAY   = "3"   // seconds between attempts
    HEALTH_TIMEOUT = "2"   // seconds per curl attempt
    // DATABASE_URL is injected from Jenkins credentials, never stored in the repo.
    DATABASE_URL   = credentials('products-db-url')
  }

  stages {
    stage('Build') {
      steps {
        sh 'docker build -t $IMAGE:$TAG .'
      }
    }

    stage('Test') {
      steps {
        // disposable Postgres for the test run
        sh '''
          docker rm -f pg-ci || true
          docker run -d --name pg-ci -e POSTGRES_PASSWORD=ci -e POSTGRES_DB=ci_db postgres:16
          # wait for DB
          for i in $(seq 1 15); do
            docker exec pg-ci pg_isready -U postgres && break
            sleep 2
          done
          docker run --rm --link pg-ci:db \
            -e DATABASE_URL="postgresql://postgres:ci@db:5432/ci_db?schema=public" \
            $IMAGE:$TAG sh -c "npx prisma migrate deploy && npm ci && npm test"
        '''
      }
      post {
        always {
          sh 'docker rm -f pg-ci || true'
        }
      }
    }

    stage('Capture known-good') {
      steps {
        // Record the image tag currently serving, for rollback. Empty on first deploy.
        script {
          env.PREVIOUS_TAG = sh(
            script: "docker inspect --format='{{index .Config.Image}}' $CONTAINER 2>/dev/null | sed 's/.*://' || true",
            returnStdout: true
          ).trim()
          echo "Previous known-good tag: '${env.PREVIOUS_TAG}'"
        }
      }
    }

    stage('Deploy') {
      steps {
        sh '''
          docker rm -f $CONTAINER || true
          docker run -d --name $CONTAINER \
            -p $APP_PORT:3001 \
            -e DATABASE_URL="$DATABASE_URL" \
            -e PORT=3001 \
            $IMAGE:$TAG
        '''
      }
    }

    stage('Health check') {
      steps {
        script {
          def healthy = false
          for (int i = 1; i <= env.HEALTH_RETRIES.toInteger(); i++) {
            def status = sh(
              script: "curl -s -m ${env.HEALTH_TIMEOUT} -o /tmp/health.out -w '%{http_code}' ${env.HEALTH_URL} || echo 000",
              returnStdout: true
            ).trim()
            def body = sh(script: "cat /tmp/health.out 2>/dev/null || true", returnStdout: true).trim()
            echo "Attempt ${i}/${env.HEALTH_RETRIES}: HTTP ${status} body=${body}"
            if (status == "200" && body.contains('"status":"healthy"')) {
              healthy = true
              break
            }
            sleep env.HEALTH_DELAY.toInteger()
          }
          if (!healthy) {
            error("Health check failed after ${env.HEALTH_RETRIES} attempts — triggering rollback")
          }
        }
      }
    }
  }

  post {
    failure {
      // Rollback only makes sense once the container has been (re)deployed.
      script {
        if (env.PREVIOUS_TAG?.trim()) {
          echo "Rolling back to previous known-good tag: ${env.PREVIOUS_TAG}"
          sh '''
            docker rm -f $CONTAINER || true
            docker run -d --name $CONTAINER \
              -p $APP_PORT:3001 \
              -e DATABASE_URL="$DATABASE_URL" \
              -e PORT=3001 \
              $IMAGE:$PREVIOUS_TAG
          '''
        } else {
          echo "No previous known-good image to roll back to (first deploy)."
        }
      }
    }
  }
}
```

- [ ] **Step 2: Lint-check the Groovy for obvious syntax issues**

Run: `grep -c 'stage(' Jenkinsfile`
Expected: `5` (Build, Test, Capture known-good, Deploy, Health check).

- [ ] **Step 3: Commit**

```bash
git add Jenkinsfile
git commit -m "ci: add Jenkins pipeline with health check and image-tag rollback"
```

---

## Task 8: README stub

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create `README.md`** with the app-level sections (infra decision notes appended later during the infra deliverable)

```markdown
# Application 1 — Products CRUD API

A small CRUD API over a `products` resource, built for the DevOps hiring task.
Business logic is intentionally trivial — the infrastructure and pipeline around it
are the point.

## Stack
Node.js 20 · TypeScript · Express · Prisma (PostgreSQL) · Jest · Docker · Jenkins.

## Endpoints
| Method | Path            | Description                     |
|--------|-----------------|---------------------------------|
| GET    | `/health`       | app + DB connectivity check     |
| GET    | `/products`     | list products                   |
| GET    | `/products/:id` | get one (404 if missing)        |
| POST   | `/products`     | create (validated)              |
| PUT    | `/products/:id` | update (404 if missing)         |
| DELETE | `/products/:id` | delete (404 if missing)         |

### `/health`
Runs `SELECT 1` through Prisma. Returns `200 {"status":"healthy","db":"up"}` when the
DB is reachable, `503 {"status":"unhealthy","db":"down"}` otherwise. The 503 is what the
Jenkins post-deploy check treats as a failed deploy.

## Local development
```bash
cp .env.example .env    # fill in DATABASE_URL locally (never commit .env)
docker compose up --build
curl localhost:3001/health
```

## Configuration
All config via environment variables — see `.env.example`. No secrets are committed.
`DATABASE_URL` is injected at runtime (Jenkins credentials in CI/CD, RDS in prod).

## Database access
All business queries use the Prisma query API (no raw SQL). The single exception is the
`/health` liveness probe, which runs `SELECT 1` — a connectivity check, not data access.

## CI/CD (Jenkins)
`Jenkinsfile` defines: build → test → deploy → health-check → rollback.

### Rollback trigger logic
The post-deploy health check polls `/health`:
- **5 attempts**, **3s** apart, **2s** timeout each (~25s max window).
- **Unhealthy** = non-200 status, connection refused, or a body without `"status":"healthy"`.
- All 5 attempts failing → roll back to the previous known-good image tag.

Rationale for the constants: 2s per attempt comfortably exceeds a normal `SELECT 1` +
HTTP round-trip; 3s spacing lets the container and DB connection pool warm up; 5 attempts
(~25s) tolerates container startup without masking a genuinely broken deploy.

## Secrets across stages
- **Build time:** no secrets in image layers (`.env` is dockerignored).
- **Deploy time:** `DATABASE_URL` comes from the Jenkins credential store.
- **Runtime:** injected as a process env var via `docker run -e`.
Nothing sensitive appears in git history or image layers.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: add README with endpoints, rollback logic, and secrets notes"
```

---

## Self-Review Notes

- **Spec coverage:** CRUD (Task 5), DB read/write (Tasks 5–6 verify), `/health` app+DB (Task 4), `.env.example` (Task 2), migrations committed (Task 2), ORM-only + raw-SQL justification (Task 5 note + README), Dockerfile + compose bonus (Task 6), Jenkinsfile build/test/deploy/health/rollback (Task 7), rollback trigger precision (Task 7 + README), secrets across stages (README + Task 7 credentials). All spec sections mapped.
- **Placeholder scan:** none — every code step is complete.
- **Type consistency:** `createApp()`, `prisma`, `productsRouter`, `healthRouter`, `validate()` used consistently across tasks.
- **Note for executor:** the throwaway Postgres on port 5433 from Task 2 is reused for local test runs in Tasks 4–5. Remove it at the end with `docker rm -f pg-tmp`.
```
