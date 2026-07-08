import { Router } from "express";
import type { RequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../db";

export const productsRouter = Router();

const asyncHandler =
  (fn: RequestHandler): RequestHandler =>
  (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next);

interface ProductInput {
  name: string;
  price: number;
  quantity: number;
}

function validate(body: any): { ok: true; value: ProductInput } | { ok: false; error: string } {
  if (typeof body?.name !== "string" || body.name.trim() === "") {
    return { ok: false, error: "name is required and must be a non-empty string" };
  }
  if (typeof body?.price !== "number" || Number.isNaN(body.price) || body.price < 0 || body.price > 99999999.99) {
    return { ok: false, error: "price is required and must be a number between 0 and 99999999.99" };
  }
  if (!Number.isInteger(body?.quantity) || body.quantity < 0) {
    return { ok: false, error: "quantity is required and must be an integer >= 0" };
  }
  return { ok: true, value: { name: body.name, price: body.price, quantity: body.quantity } };
}

productsRouter.get(
  "/",
  asyncHandler(async (_req, res) => {
    const products = await prisma.product.findMany({ orderBy: { id: "asc" } });
    res.json(products);
  })
);

productsRouter.get(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
    const product = await prisma.product.findUnique({ where: { id } });
    if (!product) return res.status(404).json({ error: "product not found" });
    res.json(product);
  })
);

productsRouter.post(
  "/",
  asyncHandler(async (req, res) => {
    const result = validate(req.body);
    if (!result.ok) return res.status(400).json({ error: result.error });
    const created = await prisma.product.create({ data: result.value });
    res.status(201).json(created);
  })
);

productsRouter.put(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
    const result = validate(req.body);
    if (!result.ok) return res.status(400).json({ error: result.error });
    try {
      const updated = await prisma.product.update({ where: { id }, data: result.value });
      res.json(updated);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
        return res.status(404).json({ error: "product not found" });
      }
      throw e;
    }
  })
);

productsRouter.delete(
  "/:id",
  asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: "invalid id" });
    try {
      await prisma.product.delete({ where: { id } });
      res.status(204).send();
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
        return res.status(404).json({ error: "product not found" });
      }
      throw e;
    }
  })
);
