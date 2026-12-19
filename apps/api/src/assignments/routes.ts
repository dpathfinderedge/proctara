import { z } from "zod";
import {
  myAssignmentsQuery,
  examCommand,
  browserReport,
  assignmentEdit,
  listQuery,
  accommodationRequest,
  reviewRequest,
  scheduleRequest,
  assignmentQuery,
  stopRequest,
} from "@proctara/contracts";
import type { Register } from "../identity/organization-routes.js";
import {
  accommodate,
  defaults,
  review,
  schedule,
  list,
  detail,
  stop,
} from "./service.js";
import { candidates, editAssignment } from "./edits.js";
import { mine, instructions } from "./learner.js";
import { exam } from "./exam.js";
import { reportBrowser } from "./browser.js";
import type { Environment } from "../config.js";
export function registerAssignments(route: Register, env: Environment) {
  route("post", "/assignments/mine/:id/signals", (tx, a, r) =>
    reportBrowser(
      tx,
      a,
      z.uuid().parse(r.params.id),
      browserReport.parse(r.body),
    ),
  );
  route("post", "/assignments/mine/:id/attempts", (tx, a, r) =>
    exam(tx, a, z.uuid().parse(r.params.id), examCommand.parse(r.body), env),
  );
  route("get", "/assignments/mine", (tx, a, r) =>
    mine(tx, a, myAssignmentsQuery.parse(r.query)),
  );
  route("get", "/assignments/mine/:id", (tx, a, r) =>
    instructions(tx, a, z.uuid().parse(r.params.id)),
  );
  route("patch", "/assignments/:id", (tx, a, r) =>
    editAssignment(
      tx,
      a,
      z.uuid().parse(r.params.id),
      assignmentEdit.parse(r.body),
    ),
  );
  route("get", "/assignments/:id/candidates", (tx, a, r) =>
    candidates(tx, a, z.uuid().parse(r.params.id), listQuery.parse(r.query)),
  );
  route("get", "/assignments/defaults", (tx, a) => defaults(tx, a));
  route("post", "/assignments/review", (tx, a, r) =>
    review(tx, a, reviewRequest.parse(r.body)),
  );
  route("post", "/assignments", (tx, a, r) =>
    schedule(tx, a, scheduleRequest.parse(r.body)),
  );
  route("get", "/assignments", (tx, a, r) =>
    list(tx, a, assignmentQuery.parse(r.query)),
  );
  route("get", "/assignments/:id", (tx, a, r) =>
    detail(tx, a, z.uuid().parse(r.params.id), assignmentQuery.parse(r.query)),
  );
  route("post", "/assignments/:id/accommodations", (tx, a, r) =>
    accommodate(
      tx,
      a,
      z.uuid().parse(r.params.id),
      accommodationRequest.parse(r.body),
    ),
  );
  route("post", "/assignments/:id/stop", (tx, a, r) =>
    stop(tx, a, z.uuid().parse(r.params.id), stopRequest.parse(r.body).action),
  );
}
