import { z } from "zod";
import { exportRequest, exportSource } from "@proctara/contracts";
import type { Environment } from "../config.js";
import type { Register } from "../identity/organization-routes.js";
import { downloadExport, listExports, requestExport } from "./service.js";

const query = z.strictObject({ source: exportSource });
export function registerExports(route: Register, env: Environment) {
  route("get", "/organization/exports", (tx, a, req) =>
    listExports(tx, a, query.parse(req.query).source),
  );
  route("post", "/organization/exports", (tx, a, req) =>
    requestExport(tx, a, exportRequest.parse(req.body), env),
  );
  route("post", "/organization/exports/:id/download", (tx, a, req) =>
    downloadExport(tx, a, z.uuid().parse(req.params.id), env),
  );
}
