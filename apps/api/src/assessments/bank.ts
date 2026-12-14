import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  bankMetadata,
  bankRow,
  draftRevision,
  type bankQuery,
  type bankSelection,
  type importRequest,
} from "@proctara/contracts";
import { author } from "./drafts.js";
import { publicationQuestions, fileLimits } from "./questions.js";
import { audit, type Actor, type Tx } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";
import { parseBankCsv } from "./bank-csv.js";

// Draft-scoped image IDs cannot be reused as private bank assets.
const question = publicationQuestions(fileLimits).element.refine(
  (q) => !q.image,
  "Remove draft-specific images.",
);
export const bankInput = bankMetadata.extend({ question });
export const bankChange = bankInput.extend(draftRevision.shape);
export const bankDetail = bankRow.extend({ question });
export const selectionResult = z.object({ questions: z.array(question) });
type Input = z.infer<typeof bankInput>;
const fields = {
  id: true,
  prompt: true,
  type: true,
  difficulty: true,
  topic: true,
  collection: true,
  revision: true,
  archivedAt: true,
} as const;
function data(input: Input) {
  return {
    collection: input.collection,
    topic: input.topic,
    difficulty: input.difficulty,
    question: input.question,
    prompt: input.question.prompt,
    type: input.question.type,
  };
}
async function capacity(
  tx: Tx,
  organizationId: string,
  limit: number | null,
  count: number,
) {
  if (
    limit !== null &&
    (await tx.bankQuestion.count({
      where: { organizationId, archivedAt: null },
    })) +
      count >
      limit
  )
    throw new IdentityError(
      409,
      "BANK_LIMIT",
      "Your organization has reached its question bank limit. Archive unused questions or contact an administrator.",
    );
}
export async function listBank(
  tx: Tx,
  a: Actor,
  query: z.infer<typeof bankQuery>,
) {
  const { scope, org } = await author(tx, a);
  const base = {
    ...scope,
    archivedAt: query.archived === "true" ? { not: null } : null,
  };
  const rows = await tx.bankQuestion.findMany({
    where: {
      ...base,
      ...(query.type ? { type: query.type } : {}),
      ...(query.collection ? { collection: query.collection } : {}),
      ...(query.topic
        ? { topic: { contains: query.topic, mode: "insensitive" } }
        : {}),
      ...(query.difficulty ? { difficulty: query.difficulty } : {}),
      ...(query.q
        ? { prompt: { contains: query.q, mode: "insensitive" } }
        : {}),
      ...(query.after ? { id: { gt: query.after } } : {}),
    },
    orderBy: { id: "asc" },
    take: 21,
    select: fields,
  });
  const groups = await tx.bankQuestion.groupBy({
    by: ["collection"],
    where: { ...base, collection: { not: "" } },
    orderBy: { collection: "asc" },
    take: 100,
  });
  return {
    items: rows.slice(0, 20),
    next: rows.length > 20 ? (rows[19]?.id ?? null) : null,
    collections: groups.map((g) => g.collection),
    imports: org.plan.bankImports,
    limits: fileLimits,
  };
}
export async function readBank(tx: Tx, a: Actor, id: string) {
  const { scope } = await author(tx, a);
  const row = await tx.bankQuestion.findFirst({
    where: { ...scope, id },
    select: { ...fields, question: true },
  });
  if (!row) throw denied();
  return { ...row, question: question.parse(row.question) };
}
type Action =
  | { kind: "create"; input: Input }
  | { kind: "edit"; id: string; input: z.infer<typeof bankChange> }
  | {
      kind: "duplicate" | "archive";
      id: string;
      input: z.infer<typeof draftRevision>;
    };
export async function changeBank(tx: Tx, a: Actor, action: Action) {
  const { scope, org } = await author(tx, a);
  const bank = tx.bankQuestion;
  if (action.kind === "create") {
    await capacity(tx, org.id, org.plan.bankLimit, 1);
    const row = await bank.create({
      data: { ...scope, ...data(action.input) },
      select: fields,
    });
    await audit(tx, a.user.id, org.id, "bank.created", row.id);
    return row;
  }
  const where = { ...scope, id: action.id, archivedAt: null };
  const current = await bank.findFirst({
    where,
    select: {
      revision: true,
      question: true,
      collection: true,
      difficulty: true,
      topic: true,
    },
  });
  if (!current) throw denied();
  if (current.revision !== action.input.revision)
    throw new IdentityError(
      409,
      "STALE_QUESTION",
      "This question changed. Reload the bank and try again.",
    );
  if (action.kind === "duplicate") {
    await capacity(tx, org.id, org.plan.bankLimit, 1);
    const row = await bank.create({
      data: { ...scope, ...data(bankChange.parse(current)) },
      select: fields,
    });
    await audit(tx, a.user.id, org.id, "bank.duplicated", row.id);
    return row;
  }
  const row = await bank.update({
    where,
    data: {
      ...(action.kind === "edit"
        ? data(action.input)
        : { archivedAt: new Date() }),
      revision: { increment: 1 },
    },
    select: fields,
  });
  await audit(
    tx,
    a.user.id,
    org.id,
    action.kind === "edit" ? "bank.updated" : "bank.archived",
    row.id,
  );
  return row;
}

export async function selectBank(
  tx: Tx,
  a: Actor,
  input: z.infer<typeof bankSelection>,
) {
  const { scope } = await author(tx, a);
  if ("ids" in input) {
    const rows = await tx.bankQuestion.findMany({
      where: { ...scope, archivedAt: null, id: { in: input.ids } },
      select: { id: true, question: true },
    });
    if (rows.length !== input.ids.length) throw denied();
    const byId = new Map(rows.map((r) => [r.id, r.question]));
    return { questions: input.ids.map((id) => question.parse(byId.get(id))) };
  }
  const rows = await tx.$queryRaw<
    { question: unknown }[]
  >`SELECT question FROM "BankQuestion" WHERE "organizationId"=${scope.organizationId} AND "ownerId"=${scope.ownerId} AND "archivedAt" IS NULL AND collection=${input.collection} ORDER BY random() LIMIT ${input.count}`;
  if (rows.length !== input.count)
    throw new IdentityError(
      409,
      "INSUFFICIENT_QUESTIONS",
      "Choose a smaller number or a collection with more questions.",
    );
  return { questions: rows.map((r) => question.parse(r.question)) };
}
export async function importBank(
  tx: Tx,
  a: Actor,
  input: z.infer<typeof importRequest>,
) {
  const { scope, org } = await author(tx, a);
  if (!org.plan.bankImports)
    throw new IdentityError(
      403,
      "IMPORT_UNAVAILABLE",
      "Question imports are unavailable on this plan.",
    );
  const { errors, rows } = parseBankCsv(input.csv, bankInput);
  const preview = rows.map((r) => ({
    type: r.question.type,
    prompt: r.question.prompt,
  }));
  if (errors.length || !input.confirm) return { errors, preview, created: 0 };
  await capacity(tx, org.id, org.plan.bankLimit, rows.length);
  const result = await tx.bankQuestion.createMany({
    data: rows.map((r) => ({ ...scope, ...data(r) })),
  });
  await audit(tx, a.user.id, org.id, "bank.imported", randomUUID());
  return { errors, preview, created: result.count };
}
