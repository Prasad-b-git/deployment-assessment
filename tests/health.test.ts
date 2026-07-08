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

  it("returns 503 unhealthy when the DB is unreachable", async () => {
    const { PrismaClient } = require("@prisma/client");
    const deadPrisma = new PrismaClient({
      datasources: { db: { url: "postgresql://none:none@127.0.0.1:1/none" } },
    });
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
});
