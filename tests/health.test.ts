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
    const spy = jest
      .spyOn(prisma, "$queryRaw")
      .mockRejectedValueOnce(new Error("db down"));
    const res = await request(app).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.status).toBe("unhealthy");
    expect(res.body.db).toBe("down");
    spy.mockRestore();
  });
});
