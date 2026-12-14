import { z } from "zod";
import {
  bankQuery,
  bankSelection,
  draftRevision,
  importRequest,
} from "@proctara/contracts";
import type { Register } from "../identity/organization-routes.js";
import {
  listBank,
  readBank,
  changeBank,
  bankInput,
  bankChange,
  selectBank,
  importBank,
} from "./bank.js";

export function registerBankRoutes(route: Register) {
  route("get", "/question-bank", (tx, a, r) =>
    listBank(tx, a, bankQuery.parse(r.query)),
  );
  route("get", "/question-bank/:id", (tx, a, r) =>
    readBank(tx, a, z.uuid().parse(r.params.id)),
  );
  route("post", "/question-bank", (tx, a, r) =>
    changeBank(tx, a, { kind: "create", input: bankInput.parse(r.body) }),
  );
  route("patch", "/question-bank/:id", (tx, a, r) =>
    changeBank(tx, a, {
      kind: "edit",
      id: z.uuid().parse(r.params.id),
      input: bankChange.parse(r.body),
    }),
  );
  for (const kind of ["duplicate", "archive"] as const)
    route("post", "/question-bank/:id/" + kind, (tx, a, r) =>
      changeBank(tx, a, {
        kind,
        id: z.uuid().parse(r.params.id),
        input: draftRevision.parse(r.body),
      }),
    );
  route("post", "/question-bank/selections", (tx, a, r) =>
    selectBank(tx, a, bankSelection.parse(r.body)),
  );
  route("post", "/question-bank/imports", (tx, a, r) =>
    importBank(tx, a, importRequest.parse(r.body)),
  );
}
