import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { PrismaPg } from "@prisma/adapter-pg";
import sharp from "sharp";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { readEnvironment } from "../src/config.js";
import { principal, type Tx } from "../src/identity/tenancy.js";
import { dashboard } from "../src/identity/organization.js";
import { exam } from "../src/assignments/exam.js";
import { evidenceAccess, submitEvidence } from "../src/assignments/evidence.js";
import { assetKey } from "../src/files/assets.js";
import { storage } from "../src/files/storage.js";
import { reconcileAsset } from "../src/files/worker.js";
import { scanImage } from "../src/files/scanner.js";

async function fixture(tx: Tx, organizationId: string) {
  const teacher = randomUUID(),
    learner = randomUUID(),
    admin = randomUUID();
  const endsAt = new Date(Date.now() + 3600000);
  const roles = [
    [teacher, "instructor"],
    [learner, "learner"],
    [admin, "admin"],
  ] as const;
  await tx.user.createMany({
    data: roles.map(([id]) => ({
      id,
      name: "Synthetic check",
      email: id + "@example.test",
      emailVerified: true,
    })),
  });
  const plan = await tx.plan.create({
    data: {
      id: randomUUID(),
      capabilities: ["browserProctoring", "webcamProctoring"],
      storageLimitBytes: 1048576n,
    },
  });
  await tx.organization.create({
    data: {
      id: organizationId,
      name: "Evidence check",
      registrationKey: randomUUID(),
      createdBy: admin,
      planId: plan.id,
    },
  });
  await tx.membership.createMany({
    data: roles.map(([id, role]) => ({ id, userId: id, role, organizationId })),
  });
  await tx.session.createMany({
    data: roles.map(([id]) => ({
      id,
      userId: id,
      activeOrganizationId: organizationId,
      token: randomUUID(),
      expiresAt: endsAt,
    })),
  });
  const settings = {
    title: "Evidence check",
    instructions: "",
    durationMinutes: 60,
    passingPercent: null,
    shuffleQuestions: false,
    shuffleOptions: false,
  };
  const draft = await tx.assessmentDraft.create({
    data: { organizationId, ownerId: teacher, ...settings },
  });
  const version = await tx.assessmentVersion.create({
    data: {
      organizationId,
      draftId: draft.id,
      number: 1,
      revision: 1,
      settings,
      questions: [
        {
          type: "boolean",
          prompt: "Synthetic check?",
          correct: false,
          required: true,
          marks: 1,
        },
      ],
      questionCount: 1,
      totalMarks: 1,
    },
  });
  const { id } = await tx.assignment.create({
    data: {
      organizationId,
      versionId: version.id,
      startsAt: new Date(Date.now() - 60000),
      endsAt,
      attemptLimit: 1,
      instructions: "",
      navigation: "free",
      security: "webcam",
      browserControls: ["focus"],
      release: "manual",
      reviewHash: randomUUID(),
    },
  });
  await tx.assignmentRecipient.create({
    data: { organizationId, assignmentId: id, membershipId: learner },
  });
  return {
    id,
    teacher: await principal(tx, teacher),
    learner: await principal(tx, learner),
    admin: await principal(tx, admin),
  };
}

let stage = "development configuration";
async function verify() {
  const env = readEnvironment();
  const branch = process.env.VERIFY_NEON_BRANCH;
  assert(env.APP_ENV === "development" && branch?.startsWith("br-"));
  assert(
    env.R2_BUCKET &&
      env.R2_BUCKET === process.env.VERIFY_R2_BUCKET &&
      env.R2_BUCKET.includes("development"),
  );
  assert(
    env.R2_ENDPOINT &&
      new URL(env.R2_ENDPOINT).hostname.endsWith(".r2.cloudflarestorage.com") &&
      new URL(env.R2_ENDPOINT).protocol === "https:",
  );
  assert(env.CLAMAV_HOST === "127.0.0.1");
  stage = "ClamAV preflight";
  const image = await sharp({
    create: { width: 800, height: 600, channels: 3, background: "#3545ac" },
  })
    .jpeg()
    .toBuffer();
  await scanImage(image, env.CLAMAV_HOST, env.CLAMAV_PORT);
  const connection = new URL(env.DATABASE_URL);
  assert(connection.hostname.endsWith(".neon.tech"));
  connection.searchParams.set("sslmode", "verify-full");
  const db = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: connection.href,
      connectionTimeoutMillis: 45000,
      max: 1,
    }),
  });
  const store = storage(env);
  const organizationId = randomUUID();
  const rollback = new Error("Intentional fixture rollback");
  let assetId: string | undefined;
  const get = (url: string) =>
    fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  async function missing(key: string) {
    const response = await get(await store.download(key));
    await response.body?.cancel();
    assert.equal(response.status, 404);
  }
  async function cleanObjects(assetId: string) {
    const results = await Promise.allSettled(
      [false, true].map(async (clean) => {
        const key = assetKey(assetId, clean);
        await store.remove(key);
        await missing(key);
      }),
    );
    if (results.some((r) => r.status === "rejected")) {
      stage = "object cleanup for synthetic asset " + assetId;
      throw Error("Cleanup failed");
    }
  }
  try {
    stage = "Neon development branch check";
    await db
      .$transaction(
        async (tx) => {
          const [target] = await tx.$queryRaw<
            { branch: string }[]
          >`SELECT current_setting('neon.branch_id', true) AS branch`;
          assert.equal(target?.branch, branch);
          stage = "synthetic admission";
          const { id, teacher, learner, admin } = await fixture(
            tx,
            organizationId,
          );
          const scope = {
            clientId: randomUUID(),
            expectedUserId: learner.user.id,
          };
          const attempt = await exam(
            tx,
            learner,
            id,
            {
              ...scope,
              action: "start",
              number: 1,
              revision: 0,
              confirmedControls: ["focus"],
              confirmedCapture: {
                intervalSeconds: env.WEBCAM_INTERVAL_SECONDS,
                retentionHours: env.EVIDENCE_RETENTION_HOURS,
              },
            },
            env,
          );
          const context = { ...scope, attemptId: attempt.id };
          stage = "reservation";
          const grant = await submitEvidence(tx, learner, env, id, {
            ...context,
            action: "reserve",
            bytes: image.length,
            contentType: "image/jpeg",
          });
          assert("url" in grant);
          assetId = grant.id;
          const where = { id: grant.id, organizationId };
          const row = () => tx.privateAsset.findUniqueOrThrow({ where });
          const used = async () =>
            (await dashboard(tx, admin)).storageUsedBytes;
          assert.equal(await used(), 1048576);
          stage = "signed R2 upload";
          const put = await fetch(grant.url, {
            method: "PUT",
            headers: { "Content-Type": "image/jpeg" },
            body: new Uint8Array(image),
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
          assert(put.ok);
          await submitEvidence(tx, learner, env, id, {
            ...context,
            action: "submit",
            assetId: grant.id,
          });
          stage = "ClamAV and worker validation";
          await reconcileAsset(tx, await row(), env, store);
          const ready = await row();
          assert(ready.state === "ready" && ready.evidenceSignalId);
          assert.equal(
            +ready.expiresAt - +ready.createdAt,
            env.EVIDENCE_RETENTION_HOURS * 3600000,
          );
          await missing(assetKey(grant.id));
          stage = "private access and accounting";
          const access = () =>
            evidenceAccess(tx, teacher, env, id, ready.evidenceSignalId ?? "");
          const signed = await access();
          const unsigned = new URL(signed.url);
          unsigned.search = "";
          const denied = await get(unsigned.href);
          await denied.body?.cancel();
          assert([400, 401, 403].includes(denied.status));
          await assert.rejects(
            evidenceAccess(tx, admin, env, id, ready.evidenceSignalId),
            { code: "ACCESS_DENIED" },
          );
          const response = await get(signed.url);
          assert(response.ok);
          const bytes = Buffer.from(await response.arrayBuffer());
          const meta = await sharp(bytes).metadata();
          assert(
            meta.format === "png" && meta.width === 640 && meta.height === 480,
          );
          assert.equal(bytes.length, ready.bytes);
          assert.equal(await used(), ready.bytes);
          stage = "retention and deletion";
          await tx.privateAsset.update({
            where,
            data: { expiresAt: new Date(Date.now() - 1000) },
          });
          await assert.rejects(access(), { code: "ACCESS_DENIED" });
          await reconcileAsset(tx, await row(), env, store);
          await missing(assetKey(grant.id, true));
          assert.equal(await used(), 0);
          assert.equal(
            await tx.browserSignal.count({
              where: { organizationId, id: ready.evidenceSignalId },
            }),
            1,
          );
          assert.equal(
            await tx.auditEvent.count({
              where: {
                organizationId,
                targetId: ready.evidenceSignalId,
                action: "evidence.expired",
              },
            }),
            1,
          );
          console.log(
            "Verified private evidence, PNG dimensions and byte accounting",
            1048576,
            ready.bytes,
            0,
          );
          throw rollback;
        },
        { maxWait: 60000, timeout: 240000 },
      )
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
    stage = "fixture rollback";
    assert.equal(
      await db.organization.count({ where: { id: organizationId } }),
      0,
    );
  } finally {
    try {
      if (assetId) {
        await cleanObjects(assetId);
      }
    } finally {
      store.close();
      await db.$disconnect();
    }
  }
  console.log("Verified fixture rollback and absence of both R2 objects.");
}
verify().catch((error: unknown) => {
  if (
    error instanceof Error &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{2,30}$/.test(error.code)
  )
    console.error("Error code", error.code);
  if (
    error instanceof assert.AssertionError &&
    typeof error.actual === "number"
  )
    console.error("Observed numeric value", error.actual);
  console.error("Development evidence check failed at", stage);
  process.exitCode = 1;
});
