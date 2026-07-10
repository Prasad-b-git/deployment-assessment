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
