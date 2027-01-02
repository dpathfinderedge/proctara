import { z } from "zod";
export * from "./identity.js";
export * from "./organization.js";
export * from "./drafts.js";
export const healthResponse = z.object({
  data: z.object({ status: z.enum(["ok", "ready"]) }),
});
export const errorResponse = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export * from "./bank.js";
export * from "./assignments.js";
export * from "./grading.js";
export * from "./results.js";
export * from "./performance.js";
export * from "./exports.js";
export * from "./billing.js";
export * from "./platform.js";
export * from "./public-site.js";
export * from "./platform-audit.js";
export * from "./catalog.js";
export * from "./checkouts.js";
