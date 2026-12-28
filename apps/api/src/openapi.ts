import { healthResponse, errorResponse } from "@proctara/contracts";
import { z } from "zod";
import { identityPaths } from "./identity/openapi.js";
function response(description: string, schema: z.ZodType) {
  return {
    description,
    content: { "application/json": { schema: z.toJSONSchema(schema) } },
  };
}
export const openApi = {
  openapi: "3.1.0",
  info: { title: "Proctara API", version: "1.0.0" },
  paths: {
    ...identityPaths,
    "/api/v1/webhooks/paystack": {
      post: {
        summary:
          "Receive test charges, subscriptions and invoice notifications for reconciliation",
        description:
          "Sign the exact raw JSON bytes. Configured endpoints require Paystack-Signature with a timestamp within five minutes. Legacy endpoints require X-Paystack-Signature instead.",
        parameters: ["Paystack-Signature", "X-Paystack-Signature"].map(
          (name) => ({ name, in: "header", schema: { type: "string" } }),
        ),
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object" } } },
        },
        responses: {
          200: { description: "Recorded or ignored" },
          400: { description: "Invalid JSON" },
          401: { description: "Invalid signature" },
          404: { description: "Test payments disabled" },
          500: response("Notification persistence failed", errorResponse),
          503: response("Transient storage failure after retry", errorResponse),
        },
      },
    },
    "/api/v1/health": {
      get: {
        summary: "Process liveness",
        responses: { "200": response("Running", healthResponse) },
      },
    },
    "/api/v1/ready": {
      get: {
        summary: "PostgreSQL and Redis readiness",
        responses: {
          "200": response("Ready", healthResponse),
          "503": response("Dependency unavailable", errorResponse),
        },
      },
    },
    "/api/v1/openapi.json": {
      get: {
        summary: "API description",
        responses: { "200": { description: "OpenAPI document" } },
      },
    },
  },
};
