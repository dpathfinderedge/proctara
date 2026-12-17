import type { z } from "zod";
import type { examCommand } from "@proctara/contracts";
import type { Environment } from "../config.js";
import { assetKey, reserveAsset } from "../files/assets.js";
import { storage } from "../files/storage.js";
import { audit, workspace, type Tx, type Actor } from "../identity/tenancy.js";
import { denied, IdentityError } from "../identity/errors.js";

export function mediaEnv(env?: Environment) {
  if (!env)
    throw new IdentityError(
      503,
      "STORAGE_UNAVAILABLE",
      "Private exam files are unavailable.",
    );
  return env;
}
type Scope = {
  organizationId: string;
  attemptId: string;
  position: number;
  ownerId: string;
};
type Limits = {
  allowedTypes: string[];
  maxBytesPerFile: number;
  maxFiles: number;
};
export async function imageFor(
  tx: Tx,
  env: Environment,
  organizationId: string,
  draftId: string,
  image: { id: string; alt: string },
) {
  const asset = await tx.privateAsset.findFirst({
    where: {
      id: image.id,
      organizationId,
      draftId,
      purpose: "question",
      state: "ready",
      attached: true,
      published: true,
    },
    select: { sourceId: true },
  });
  if (!asset) throw denied();
  const store = storage(env);
  try {
    return {
      alt: image.alt,
      url: await store.download(assetKey(asset.sourceId ?? image.id, true)),
    };
  } finally {
    store.close();
  }
}

export async function answerFiles(tx: Tx, scope: Scope) {
  const rows = await tx.privateAsset.findMany({
    where: {
      ...scope,
      purpose: "answer",
      state: { not: "deleted" },
      OR: [{ attached: true }, { expiresAt: { gt: new Date() } }],
    },
    orderBy: { createdAt: "asc" },
    take: 4,
    select: {
      id: true,
      attached: true,
      contentType: true,
      fileName: true,
      uploadBytes: true,
      state: true,
    },
  });
  return rows.map(({ uploadBytes, ...file }) => ({
    ...file,
    bytes: uploadBytes,
  }));
}
function invalid(message: string): never {
  throw new IdentityError(409, "EXAM_FILE_CONFLICT", message);
}
export async function changeFile(
  tx: Tx,
  actor: Actor,
  env: Environment,
  scope: Scope,
  limits: Limits,
  input: Extract<
    z.infer<typeof examCommand>,
    { file: unknown } | { assetId: string }
  >,
) {
  if (input.position !== scope.position) throw denied();
  const files = await answerFiles(tx, scope);
  if (input.action === "reserve") {
    const { file } = input;
    if (
      !limits.allowedTypes.includes(file.contentType) ||
      file.bytes > limits.maxBytesPerFile
    )
      invalid("Check the permitted file types and size.");
    if (files.length >= limits.maxFiles || files.some((f) => !f.attached))
      invalid("Finish or discard the current upload before adding another.");
    const member = await workspace(tx, actor, scope.organizationId);
    return reserveAsset(tx, actor, env, member, {
      purpose: "answer",
      attemptId: scope.attemptId,
      position: scope.position,
      ...file,
    });
  }
  const file = files.find((f) => f.id === input.assetId);
  if (!file) throw denied();
  const { organizationId } = scope;
  const where = {
    ...scope,
    id: file.id,
    state: file.state,
    attached: file.attached,
    purpose: "answer",
  };
  if (input.action === "scan" && file.state !== "pending")
    invalid("This file is no longer awaiting upload.");
  if (input.action === "attach" && (file.state !== "ready" || file.attached))
    invalid("Only a validated file can be attached.");
  const changed = await tx.privateAsset.updateMany({
    where,
    data:
      input.action === "scan"
        ? { state: "scanning" }
        : input.action === "attach"
          ? { attached: true }
          : {
              attached: false,
              state: "deleted",
              expiresAt: new Date(Date.now() + 300000),
            },
  });
  if (!changed.count)
    invalid("The file changed. Refresh its status and try again.");
  await audit(
    tx,
    actor.user.id,
    organizationId,
    "answer." + input.action,
    file.id,
  );
  return undefined;
}
