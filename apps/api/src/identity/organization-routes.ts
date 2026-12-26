import type { Request } from "express";
import { performance as performanceReport } from "../assignments/performance.js";
import { activity } from "../assignments/activity.js";
import { reportQuery } from "@proctara/contracts";
import { listOversight } from "../assessments/oversight.js";
import { oversightQuery } from "@proctara/contracts";
import { z } from "zod";
import {
  cohortInput,
  cohortChange,
  cohortQuery,
  rosterInput,
  listQuery,
  auditQuery,
  organizationSettings,
} from "@proctara/contracts";
import type { Tx, Actor } from "./tenancy.js";
import {
  listCohorts,
  createCohort,
  updateCohort,
  listLearners,
  changeRoster,
} from "./cohorts.js";
import {
  readSettings,
  saveSettings,
  listAudit,
  dashboard,
} from "./organization.js";

export type Register = (
  method: "get" | "post" | "patch" | "delete",
  path: string,
  operation: (tx: Tx, actor: Actor, request: Request) => Promise<unknown>,
  isolationLevel?: "RepeatableRead",
) => void;
export function registerOrganizationRoutes(route: Register) {
  route("get", "/organization/settings", (tx, a) => readSettings(tx, a));
  route("patch", "/organization/settings", (tx, a, req) =>
    saveSettings(tx, a, organizationSettings.parse(req.body)),
  );
  route("get", "/organization/audit", (tx, a, req) =>
    listAudit(tx, a, auditQuery.parse(req.query)),
  );
  route("get", "/organization/assessments", (tx, a, req) =>
    listOversight(tx, a, oversightQuery.parse(req.query)),
  );
  route(
    "get",
    "/organization/performance",
    (tx, a, req) => performanceReport(tx, a, reportQuery.parse(req.query)),
    "RepeatableRead",
  );
  route("get", "/organization/activity", activity, "RepeatableRead");
  route("get", "/organization/dashboard", (tx, a) => dashboard(tx, a));
  route("get", "/cohorts", (tx, a, req) =>
    listCohorts(tx, a, cohortQuery.parse(req.query)),
  );
  route("post", "/cohorts", (tx, a, req) =>
    createCohort(tx, a, cohortInput.parse(req.body)),
  );
  route("patch", "/cohorts/:id", (tx, a, req) =>
    updateCohort(
      tx,
      a,
      z.uuid().parse(req.params.id),
      cohortChange.parse(req.body),
    ),
  );
  route("get", "/cohorts/:id/members", (tx, a, req) =>
    listLearners(
      tx,
      a,
      listQuery.parse(req.query),
      z.uuid().parse(req.params.id),
    ),
  );
  route("post", "/cohorts/:id/members", (tx, a, req) =>
    changeRoster(
      tx,
      a,
      z.uuid().parse(req.params.id),
      rosterInput.parse(req.body).membershipIds,
      false,
    ),
  );
  route("delete", "/cohorts/:id/members", (tx, a, req) =>
    changeRoster(
      tx,
      a,
      z.uuid().parse(req.params.id),
      rosterInput.parse(req.body).membershipIds,
      true,
    ),
  );
  route("get", "/cohorts/eligible-learners", (tx, a, req) =>
    listLearners(tx, a, listQuery.parse(req.query)),
  );
}
