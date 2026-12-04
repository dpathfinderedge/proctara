import { expect, test } from "vitest";
import request from "supertest";
import { createApp } from "../src/app.js";
import { environment } from "../src/config.js";
import { healthResponse, errorResponse } from "@proctara/contracts";
const origin = "http://localhost:3000";
const app = createApp(origin, async () => {});
test("liveness and readiness follow shared contracts", async () => {
  for (const [path, status] of [
    ["health", "ok"],
    ["ready", "ready"],
  ]) {
    const res = await request(app)
      .get("/api/v1/" + path)
      .expect(200);
    expect(healthResponse.parse(res.body).data.status).toBe(status);
  }
});
test("dependency failure reveals no infrastructure details", async () => {
  const down = createApp(origin, async () => {
    throw Error("secret provider detail");
  });
  const res = await request(down).get("/api/v1/ready").expect(503);
  expect(errorResponse.parse(res.body).error.code).toBe("SERVICE_UNAVAILABLE");
  expect(res.text).not.toContain("secret");
});
test("CORS permits only the configured web origin", async () => {
  const allowed = await request(app)
    .get("/api/v1/health")
    .set("Origin", origin);
  expect(allowed.headers["access-control-allow-origin"]).toBe(origin);
  const denied = await request(app)
    .get("/api/v1/health")
    .set("Origin", "https://example.org");
  expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
});
test("unknown routes and documentation", async () => {
  const res = await request(app).get("/missing").expect(404);
  expect(errorResponse.parse(res.body).error.code).toBe("NOT_FOUND");
  await request(app).get("/api/v1/openapi.json").expect(200);
});
test("rejects insecure hosted origin", () => {
  expect(
    environment.safeParse({
      APP_ENV: "production",
      WEB_ORIGIN: origin,
      DATABASE_URL: "postgresql://localhost/db",
      REDIS_URL: "redis://localhost",
    }).success,
  ).toBe(false);
});
