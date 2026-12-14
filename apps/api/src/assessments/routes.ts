import { z } from "zod";
import {
  draftQuery,
  duplicateDraftInput,
  draftEdit,
  draftCreate,
  draftRevision,
} from "@proctara/contracts";
import type { Register } from "../identity/organization-routes.js";
import { questionEdit } from "./questions.js";
import {
  readQuestions,
  duplicateDraft,
  listDrafts,
  createDraft,
  changeDraft,
} from "./drafts.js";

import { publish, history, version } from "./versions.js";
export function registerDraftRoutes(route: Register) {
  route("post", "/assessments/:id/copies", (tx, a, req) =>
    duplicateDraft(
      tx,
      a,
      z.uuid().parse(req.params.id),
      duplicateDraftInput.parse(req.body),
    ),
  );
  route("post", "/assessments/:id/versions", (tx, a, req) =>
    publish(
      tx,
      a,
      z.uuid().parse(req.params.id),
      draftRevision.parse(req.body).revision,
    ),
  );
  route("get", "/assessments/:id/versions", (tx, a, req) =>
    history(
      tx,
      a,
      z.uuid().parse(req.params.id),
      z
        .strictObject({
          before: z.coerce.number().int().positive().max(2147483647).optional(),
        })
        .parse(req.query).before,
    ),
  );
  route("get", "/assessments/:id/versions/:versionId", (tx, a, req) =>
    version(
      tx,
      a,
      z.uuid().parse(req.params.id),
      z.uuid().parse(req.params.versionId),
    ),
  );
  route("get", "/assessments/:id/questions", (tx, a, req) =>
    readQuestions(tx, a, z.uuid().parse(req.params.id)),
  );
  route("patch", "/assessments/:id/questions", (tx, a, req) =>
    changeDraft(tx, a, z.uuid().parse(req.params.id), {
      action: "questions",
      input: questionEdit.parse(req.body),
    }),
  );
  route("get", "/assessments", (tx, a, req) =>
    listDrafts(tx, a, draftQuery.parse(req.query)),
  );
  route("post", "/assessments", (tx, a, req) =>
    createDraft(tx, a, draftCreate.parse(req.body).title),
  );
  route("patch", "/assessments/:id", (tx, a, req) =>
    changeDraft(tx, a, z.uuid().parse(req.params.id), {
      action: "edit",
      input: draftEdit.parse(req.body),
    }),
  );
  route("post", "/assessments/:id/archive", (tx, a, req) =>
    changeDraft(tx, a, z.uuid().parse(req.params.id), {
      action: "archive",
      ...draftRevision.parse(req.body),
    }),
  );
  route("delete", "/assessments/:id", (tx, a, req) =>
    changeDraft(tx, a, z.uuid().parse(req.params.id), {
      action: "delete",
      ...draftRevision.parse(req.body),
    }),
  );
}
