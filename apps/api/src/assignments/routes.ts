import { z } from "zod";
import {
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
export function registerAssignments(route: Register) {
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
