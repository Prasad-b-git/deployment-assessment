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

  it("returns 404 when updating a missing product", async () => {
    const res = await request(app)
      .put("/products/999999")
      .send({ name: "X", price: 1, quantity: 1 });
    expect(res.status).toBe(404);
  });

  it("rejects invalid input on update with 400", async () => {
    const created = await request(app)
      .post("/products")
      .send({ name: "E", price: 1, quantity: 1 });
    const res = await request(app)
      .put(`/products/${created.body.id}`)
      .send({ name: "", price: 1, quantity: 1 });
    expect(res.status).toBe(400);
  });

  it("returns 400 for a non-integer id", async () => {
    const res = await request(app).get("/products/abc");
    expect(res.status).toBe(400);
  });
});
