import { z } from "zod";
import { auditQuery } from "./organization.js";
import { reportQuery } from "./performance.js";

export const exportFormat = z.enum(["csv", "xlsx", "pdf"]);
export const exportSource = z.enum(["performance", "audit"]);
export const exportInput = z.discriminatedUnion("source", [
  z.strictObject({
    source: z.literal("performance"),
    format: exportFormat,
    filters: reportQuery.refine(
      (q) => q.page === 1,
      "Exports include every page.",
    ),
  }),
  z.strictObject({
    source: z.literal("audit"),
    format: exportFormat,
    filters: auditQuery.refine(
      (q) => !q.after && !q.q?.includes("\0") && !q.action?.includes("\0"),
      "Invalid audit filters.",
    ),
  }),
]);
export const exportRequest = z.strictObject({
  requestKey: z.uuid(),
  input: exportInput,
});
export const exportStatus = z.strictObject({
  id: z.uuid(),
  source: exportSource,
  format: exportFormat,
  label: z.string(),
  state: z.enum(["queued", "processing", "ready", "failed"]),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  issue: z.enum(["limit", "unavailable", "access"]).nullable(),
});
export const exportList = z.strictObject({
  enabled: z.boolean(),
  items: z.array(exportStatus).max(10),
});
export const exportDownload = z.strictObject({
  url: z.url(),
  expiresIn: z.int().min(1).max(60),
});
