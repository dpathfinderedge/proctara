import { validatePdf } from "./pdf.js";
import { Queue, Worker } from "bullmq";
import sharp from "sharp";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { queueOptions } from "../queue.js";
import { logger } from "../logger.js";
import { storage } from "./storage.js";
import { assetKey, evidenceUploadWindowMs } from "./assets.js";
import { scanImage } from "./scanner.js";

async function cleanImage(
  bytes: Buffer,
  row: { contentType: string; purpose: string },
) {
  const decoded = sharp(bytes, {
    limitInputPixels: 16000000,
    failOn: "warning",
  });
  const meta = await decoded.metadata();
  if (
    (meta.format !== "png" && meta.format !== "jpeg") ||
    (meta.pages ?? 1) !== 1 ||
    `image/${meta.format}` !== row.contentType
  )
    throw Error("Unsupported image content");
  // Preserve the dimensions and orientation of submitted work. Remove metadata
  // and any trailing data by decoding and re-encoding the pixels.
  if (row.purpose === "answer") {
    const image = decoded.autoOrient();
    return meta.format === "jpeg"
      ? image.jpeg({ quality: 94 }).toBuffer()
      : image.png().toBuffer();
  }
  if (row.purpose === "evidence")
    return decoded
      .autoOrient()
      .resize(640, 480, { fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
  return decoded
    .resize(1024, 1024, { fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
}
export async function processAssets(db: PrismaClient, env: Environment) {
  if (!env.CLAMAV_HOST) return;
  const host = env.CLAMAV_HOST,
    store = storage(env);
  try {
    const quarantineCutoff = new Date(Date.now() - evidenceUploadWindowMs);
    const rows = await db.privateAsset.findMany({
      where: {
        OR: [
          { state: "scanning" },
          {
            state: "ready",
            purpose: "evidence",
            quarantineCleaned: false,
            createdAt: { lte: quarantineCutoff },
          },
          {
            state: "ready",
            purpose: { in: ["question", "answer", "evidence"] },
            attached: false,
            copies: { none: {} },
            expiresAt: { lt: new Date() },
          },
          {
            state: "ready",
            quarantineCleaned: false,
            expiresAt: { lt: new Date() },
          },
          {
            state: { in: ["pending", "rejected", "deleted"] },
            OR: [{ copies: { none: {} } }, { quarantineCleaned: false }],
            expiresAt: { lt: new Date() },
          },
        ],
      },
      take: 10,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    for (const candidate of rows) {
      try {
        await db.$transaction(
          async (tx) => {
            // Let overlapping workers move on to the next independent upload.
            if (
              candidate.purpose === "answer" ||
              candidate.purpose === "evidence"
            ) {
              const locked = await tx.$queryRaw<
                { id: string }[]
              >`SELECT id FROM "PrivateAsset" WHERE id=${candidate.id} FOR UPDATE SKIP LOCKED`;
              if (!locked.length) return;
            } else
              await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${candidate.organizationId} FOR UPDATE`;
            const row = await tx.privateAsset.findUnique({
              where: { id: candidate.id },
              include: { copies: { select: { id: true }, take: 1 } },
            });
            if (!row) return;
            if (
              row.copies.length > 0 ||
              (row.state === "ready" &&
                (!["question", "answer", "evidence"].includes(row.purpose) ||
                  row.attached))
            ) {
              if (!row.quarantineCleaned && row.expiresAt < new Date()) {
                await store.remove(assetKey(row.id));
                await tx.privateAsset.update({
                  where: { id: row.id },
                  data: { quarantineCleaned: true },
                });
              }
              return;
            }
            if (row.expiresAt < new Date()) {
              // Only the original row owns storage. Recheck references above
              // after acquiring the same organization lock as duplication.
              if (!row.sourceId) {
                await store.remove(assetKey(row.id));
                await store.remove(assetKey(row.id, true));
              }
              if (row.purpose === "evidence")
                await tx.auditEvent.create({
                  data: {
                    organizationId: row.organizationId,
                    action: "evidence.expired",
                    targetId: row.evidenceSignalId ?? row.id,
                  },
                });
              await tx.privateAsset.delete({ where: { id: row.id } });
              return;
            }
            // A signed PUT can be replayed after the initial quarantine delete.
            // Sweep once more after the grant window, independently of retention.
            if (
              row.purpose === "evidence" &&
              row.state === "ready" &&
              !row.quarantineCleaned &&
              row.createdAt <= quarantineCutoff
            ) {
              await store.remove(assetKey(row.id));
              await tx.privateAsset.update({
                where: { id: row.id },
                data: { quarantineCleaned: true },
              });
              return;
            }
            if (row.state !== "scanning") return;
            const bytes = await store.read(assetKey(row.id), row.uploadBytes);
            await scanImage(bytes, host, env.CLAMAV_PORT);
            const pdf =
              row.purpose === "answer" && row.contentType === "application/pdf";
            if (pdf) await validatePdf(bytes, env.QPDF_PATH);
            const clean = pdf ? bytes : await cleanImage(bytes, row);
            // Reservation is the maximum permitted final size; encoding must not bypass quota accounting.
            if (clean.length > row.bytes)
              throw Error("Encoded image exceeds reserved size");
            await store.write(
              assetKey(row.id, true),
              clean,
              row.purpose === "answer" ? row.contentType : "image/png",
            );
            const member = await tx.membership.findFirst({
              where: {
                organizationId: row.organizationId,
                userId: row.ownerId,
                active: true,
                removedAt: null,
                ...(row.purpose === "question"
                  ? {
                      role: "instructor",
                      drafts: {
                        some: { id: row.draftId ?? "", archivedAt: null },
                      },
                    }
                  : {}),
                ...(row.purpose === "logo" ? { role: "admin" } : {}),
                ...(row.purpose === "answer" || row.purpose === "evidence"
                  ? {
                      role: "learner" as const,
                      deliveries: {
                        some: {
                          removedAt: null,
                          attempts: {
                            some: {
                              id: row.attemptId ?? "",
                              ...(row.purpose === "answer"
                                ? {
                                    finishedAt: null,
                                    deadline: { gt: new Date() },
                                  }
                                : {
                                    evidenceEnabled: true,
                                    recipient: {
                                      OR: [
                                        { cameraAlternative: null },
                                        { cameraAlternative: "declined" },
                                      ],
                                      assignment: { security: "webcam" },
                                    },
                                  }),
                            },
                          },
                        },
                      },
                    }
                  : {}),
              },
            });
            if (!member) throw Error("Upload permission revoked");
            if (row.purpose === "avatar" || row.purpose === "logo")
              await tx.privateAsset.updateMany({
                where: {
                  organizationId: row.organizationId,
                  purpose: row.purpose,
                  state: "ready",
                  ...(row.purpose === "avatar" ? { ownerId: row.ownerId } : {}),
                },
                data: {
                  state: "deleted",
                  expiresAt: new Date(Date.now() + 300000),
                },
              });
            // Validation may finish after submission. Only a still submitted before
            // the deadline can reach the scanning state.
            // A slow scan may outlive retention. Leave the expired row for
            // cleanup without publishing a snapshot or granting access.
            if (row.purpose === "evidence" && row.expiresAt <= new Date())
              return;
            const signal =
              row.purpose === "evidence" && row.attemptId
                ? await tx.browserSignal.create({
                    data: {
                      organizationId: row.organizationId,
                      attemptId: row.attemptId,
                      kind: "snapshot",
                      recordedAt: row.createdAt,
                    },
                  })
                : null;
            await tx.privateAsset.update({
              where: { id: row.id },
              data: {
                state: "ready",
                bytes: clean.length,
                evidenceSignalId: signal?.id ?? null,
              },
            });
            await tx.auditEvent.create({
              data: {
                organizationId: row.organizationId,
                actorId: row.ownerId,
                action: "asset.validated",
                targetId: row.id,
              },
            });
            await store.remove(assetKey(row.id));
          },
          { timeout: 60000 },
        );
      } catch {
        // Failed cleanup must remain due on the next pass. A failed scan
        // may shorten retention but can never extend it.
        await db.privateAsset.updateMany({
          where: {
            id: candidate.id,
            state: "scanning",
            expiresAt: { gt: new Date() },
          },
          data: {
            state: "rejected",
            expiresAt: new Date(
              Math.min(+candidate.expiresAt, Date.now() + 300000),
            ),
          },
        });
        logger.warn(
          { assetId: candidate.id },
          "Private asset reconciliation failed",
        );
      }
    }
  } finally {
    store.close();
  }
}
export async function startAssetWorker(db: PrismaClient, env: Environment) {
  const options = queueOptions(env),
    queue = new Queue("private-assets", options);
  await queue.upsertJobScheduler(
    "validate-and-clean",
    { every: 5000 },
    { name: "reconcile", opts: { removeOnComplete: 10, removeOnFail: 50 } },
  );
  const worker = new Worker(
    "private-assets",
    () => processAssets(db, env),
    options,
  );
  worker.on("error", () => logger.error("Private asset worker unavailable"));
  worker.on("failed", () =>
    logger.error("Private asset reconciliation failed"),
  );
  return async () => {
    await worker.close();
    await queue.close();
  };
}
