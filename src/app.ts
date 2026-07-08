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
