import express, { Express } from "express";
import type { Request, Response, NextFunction } from "express";
import path from "path";
import { productsRouter } from "./routes/products";
import { healthRouter } from "./routes/health";

export function createApp(): Express {
  const app = express();
  app.use(express.json());
  // Optional dev/demo UI: a single static page for exercising the API by hand.
  app.use(express.static(path.join(__dirname, "..", "public")));
  app.use("/health", healthRouter);
  app.use("/products", productsRouter);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: "internal server error" });
  });
  return app;
}
