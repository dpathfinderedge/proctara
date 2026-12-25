import { reviewSubmission, grantAnswer } from "./submission-review.js";
import { gradeEdit, answerAccess } from "@proctara/contracts";
import { result, results } from "./results.js";
import { publishResult } from "./release.js";
import { setReview } from "./answer-review.js";
import { reviewAccess, resultQuery, publishInput } from "@proctara/contracts";
import { analytics } from "./analytics.js";
import { gradingQueue } from "./grading-queue.js";
import { evidenceAccess, submitEvidence } from "./evidence.js";
import {
  evidenceAccess as evidenceRequest,
  evidenceCommand,
} from "@proctara/contracts";
import { cameraRequest, cameraDecision } from "./alternatives.js";
import { requestAlternative, decideAlternative } from "@proctara/contracts";
import { history, timeline, reviewSignal } from "./signal-reviews.js";
import {
  signalQuery,
  historyQuery,
  reviewSignalInput,
} from "@proctara/contracts";
import { alerts, markAlertRead } from "./alerts.js";
import { alertQuery, alertRead } from "@proctara/contracts";
import { z } from "zod";
import {
  gradingQuery,
  monitorQuery,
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
  monitor,
  liveAssignments,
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
  // Keep authorization, counts and page contents on the same snapshot,
  // without taking the organization lock that serializes exam commands.
  const monitoringGet = (path: string, read: Parameters<Register>[2]) =>
    route("get", path, read, "RepeatableRead");
  route(
    "get",
    "/assignments/:id/analytics",
    (tx, a, r) => analytics(tx, a, z.uuid().parse(r.params.id)),
    "RepeatableRead",
  );
  const development = env.APP_ENV === "development" || env.APP_ENV === "test";
  route(
    "get",
    "/assignments/:id/grading",
    (tx, a, r) =>
      gradingQueue(
        tx,
        a,
        z.uuid().parse(r.params.id),
        gradingQuery.parse(r.query),
      ),
    "RepeatableRead",
  );
  route(
    "get",
    "/assignments/mine/results",
    (tx, a, r) => results(tx, a, resultQuery.parse(r.query)),
    "RepeatableRead",
  );
  route(
    "get",
    "/assignments/mine/results/:id",
    (tx, a, r) => result(tx, a, z.uuid().parse(r.params.id)),
    "RepeatableRead",
  );
  const submission = "/assignments/:id/grading/:attemptId";
  route(
    "get",
    submission,
    (tx, a, r) =>
      reviewSubmission(
        tx,
        a,
        z.uuid().parse(r.params.id),
        z.uuid().parse(r.params.attemptId),
      ),
    "RepeatableRead",
  );
  route("patch", submission, (tx, a, r) =>
    reviewSubmission(
      tx,
      a,
      z.uuid().parse(r.params.id),
      z.uuid().parse(r.params.attemptId),
      gradeEdit.parse(r.body),
    ),
  );
  route("patch", submission + "/answer-review", (tx, a, r) =>
    setReview(
      tx,
      a,
      z.uuid().parse(r.params.id),
      z.uuid().parse(r.params.attemptId),
      reviewAccess.parse(r.body).enabled,
    ),
  );
  route("post", submission + "/release", (tx, a, r) =>
    publishResult(
      tx,
      a,
      z.uuid().parse(r.params.id),
      z.uuid().parse(r.params.attemptId),
      publishInput.parse(r.body).revision,
    ),
  );
  route("post", submission + "/file-access", (tx, a, r) =>
    grantAnswer(
      tx,
      a,
      env,
      z.uuid().parse(r.params.id),
      z.uuid().parse(r.params.attemptId),
      answerAccess.parse(r.body),
    ),
  );
  monitoringGet("/assignments/:id/alerts", (tx, a, r) =>
    alerts(tx, a, z.uuid().parse(r.params.id), alertQuery.parse(r.query)),
  );
  route("post", "/assignments/:id/alerts/read", (tx, a, r) =>
    markAlertRead(
      tx,
      a,
      z.uuid().parse(r.params.id),
      alertRead.parse(r.body).signalId,
    ),
  );
  route("post", "/assignments/mine/:id/camera-requests", (tx, a, r) =>
    cameraRequest(
      tx,
      a,
      z.uuid().parse(r.params.id),
      requestAlternative.parse(r.body).expectedUserId,
    ),
  );
  route("post", "/assignments/:id/camera-decisions", (tx, a, r) =>
    cameraDecision(
      tx,
      a,
      z.uuid().parse(r.params.id),
      decideAlternative.parse(r.body),
    ),
  );
  route("post", "/assignments/mine/:id/evidence", (tx, a, r) =>
    submitEvidence(
      tx,
      a,
      env,
      z.uuid().parse(r.params.id),
      evidenceCommand.parse(r.body),
    ),
  );
  route("post", "/assignments/:id/evidence-access", (tx, a, r) =>
    evidenceAccess(
      tx,
      a,
      env,
      z.uuid().parse(r.params.id),
      evidenceRequest.parse(r.body).signalId,
    ),
  );
  monitoringGet("/assignments/:id/signals", (tx, a, r) =>
    timeline(tx, a, z.uuid().parse(r.params.id), signalQuery.parse(r.query)),
  );
  monitoringGet("/assignments/:id/signal-reviews", (tx, a, r) =>
    history(tx, a, z.uuid().parse(r.params.id), historyQuery.parse(r.query)),
  );
  route("post", "/assignments/:id/signal-reviews", (tx, a, r) =>
    reviewSignal(
      tx,
      a,
      z.uuid().parse(r.params.id),
      reviewSignalInput.parse(r.body),
    ),
  );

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
  monitoringGet("/assignments/live", (tx, a, r) =>
    liveAssignments(tx, a, assignmentQuery.parse(r.query)),
  );
  monitoringGet("/assignments/:id/monitoring", (tx, a, r) =>
    monitor(tx, a, z.uuid().parse(r.params.id), monitorQuery.parse(r.query)),
  );
  route("get", "/assignments/mine", (tx, a, r) =>
    mine(tx, a, myAssignmentsQuery.parse(r.query)),
  );
  route("get", "/assignments/mine/:id", (tx, a, r) =>
    instructions(tx, a, z.uuid().parse(r.params.id), env),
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
  route("get", "/assignments/defaults", (tx, a) =>
    defaults(tx, a, development),
  );
  route("post", "/assignments/review", (tx, a, r) =>
    review(tx, a, reviewRequest.parse(r.body), development),
  );
  route("post", "/assignments", (tx, a, r) =>
    schedule(tx, a, scheduleRequest.parse(r.body), development),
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
