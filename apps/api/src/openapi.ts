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
