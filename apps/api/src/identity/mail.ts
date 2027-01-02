import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import {
  billingDelivery,
  billingRecipient,
} from "../billing/invoice-notice-policy.js";
import { testKey } from "../billing/paystack.js";
import { salesDestination } from "../billing/sales-destination.js";
import { submissionMessage } from "../assignments/submissions.js";
import { currentMessage } from "../assignments/messages.js";
import nodemailer from "nodemailer";
import { Queue, Worker } from "bullmq";
import { z } from "zod";
import type { PrismaClient, Prisma } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { queueOptions } from "../queue.js";
import { logger } from "../logger.js";

const messageSchema = z.object({
  to: z.email(),
  subject: z.string(),
  text: z.string(),
  billing: billingDelivery.optional(),
  publicContact: z.strictObject({ preview: z.boolean() }).optional(),
  sales: z.strictObject({ email: z.email(), preview: z.boolean() }).optional(),
  assignmentMessageId: z.uuid().optional(),
  invitationId: z.uuid().optional(),
  submissionAttemptId: z.uuid().optional(),
  // Retain the encrypted outbox key for expiry messages queued by older workers.
  expiry: z
    .strictObject({
      state: z.enum(["trial", "expired", "pastDue"]).optional(),
      memberId: z.uuid(),
      organizationId: z.uuid(),
      changeId: z.string().regex(/^[1-9]\d*$/),
    })
    .optional(),
});
type Message = z.infer<typeof messageSchema>;
function encryptionKey(secret: string) {
  return Buffer.from(
    hkdfSync("sha256", secret, "proctara-mail", "pending-delivery-v1", 32),
  );
}
export function enqueueMail(
  tx: Pick<Prisma.TransactionClient, "mailDelivery">,
  secret: string,
  message: Message,
) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(secret), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(messageSchema.parse(message)), "utf8"),
    cipher.final(),
  ]);
  return tx.mailDelivery.create({
    data: {
      payload: Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
        "base64",
      ),
    },
    select: { id: true },
  });
}
function decode(secret: string, payload: string) {
  const bytes = Buffer.from(payload, "base64");
  const cipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(secret),
    bytes.subarray(0, 12),
  );
  cipher.setAuthTag(bytes.subarray(12, 28));
  return messageSchema.parse(
    JSON.parse(
      Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString("utf8"),
    ),
  );
}
async function finishDelivery(
  db: PrismaClient,
  id: string,
  state: "accepted" | "failed",
) {
  // Record the outcome before deleting the encrypted message and its link.
  await db.$transaction([
    db.enterpriseInquiry.updateMany({
      where: { deliveryId: id, state: "queued" },
      data: { state },
    }),
    db.mailDelivery.deleteMany({ where: { id } }),
  ]);
}

export async function deliverPending(
  db: PrismaClient,
  env: Environment,
  deliveryId?: string,
) {
  const due = await db.mailDelivery.findMany({
    where: {
      ...(deliveryId !== undefined && { id: deliveryId }),
      availableAt: { lte: new Date() },
    },
    orderBy: { availableAt: "asc" },
    take: 25,
  });
  for (const row of due) {
    if (Date.now() - row.createdAt.getTime() >= 86400000) {
      await finishDelivery(db, row.id, "failed");
      logger.error({ deliveryId: row.id }, "Expired pending email");
      continue;
    }
    const claimed = await db.mailDelivery.updateMany({
      where: { id: row.id, availableAt: row.availableAt },
      data: {
        availableAt: new Date(Date.now() + 60000),
        attempts: { increment: 1 },
      },
    });
    if (!claimed.count) continue;
    try {
      const {
        assignmentMessageId,
        invitationId,
        submissionAttemptId,
        expiry,
        billing,
        sales,
        publicContact,
        ...message
      } = decode(env.AUTH_SECRET, row.payload);
      if (invitationId) {
        const available = await db.invitation.findFirst({
          where: {
            id: invitationId,
            email: message.to,
            closedAt: null,
            expiresAt: { gt: new Date() },
            organization: { access: "active" },
          },
          select: { id: true },
        });
        if (!available) {
          await db.mailDelivery.deleteMany({ where: { id: row.id } });
          continue;
        }
      }
      if (publicContact) {
        const destination = await salesDestination(db, env);
        if (
          !destination ||
          destination.to !== message.to ||
          destination.preview !== publicContact.preview
        ) {
          await db.mailDelivery.deleteMany({ where: { id: row.id } });
          continue;
        }
      }
      if (sales) {
        const target = await salesDestination(db, env);
        const eligible =
          target &&
          target.to === message.to &&
          target.preview === sales.preview &&
          (await db.enterpriseInquiry.findFirst({
            where: {
              deliveryId: row.id,
              state: "queued",
              member: {
                organization: { access: "active" },
                active: true,
                role: "admin",
                removedAt: null,
                user: {
                  disabled: false,
                  emailVerified: true,
                  email: sales.email,
                },
                OR: [
                  { organization: { requireAdminMfa: false } },
                  { user: { twoFactorEnabled: true } },
                ],
              },
            },
            select: { id: true },
          }));
        if (!eligible) {
          await finishDelivery(db, row.id, "failed");
          continue;
        }
      }
      if (billing) {
        const valid =
          testKey(env) &&
          (await db.notice.findFirst({
            where: billingRecipient(billing, message.to),
            select: { id: true },
          }));
        if (!valid) {
          await db.mailDelivery.deleteMany({ where: { id: row.id } });
          continue;
        }
      }
      if (expiry) {
        const state = expiry.state ?? "expired";
        const allowed = await db.membership.findFirst({
          where: {
            id: expiry.memberId,
            organizationId: expiry.organizationId,
            role: "admin",
            active: true,
            removedAt: null,
            user: { disabled: false, emailVerified: true, email: message.to },
            OR: [
              { organization: { requireAdminMfa: false } },
              { user: { twoFactorEnabled: true } },
            ],
            organization: {
              subscriptionState: state,
              ...(state !== "expired" ? { periodEnd: { gt: new Date() } } : {}),
              subscriptionChanges: {
                some: { id: BigInt(expiry.changeId), state },
                none: { id: { gt: BigInt(expiry.changeId) } },
              },
            },
          },
          select: { id: true },
        });
        if (!allowed) {
          await db.mailDelivery.deleteMany({ where: { id: row.id } });
          continue;
        }
      }
      if (assignmentMessageId || submissionAttemptId) {
        const current = assignmentMessageId
          ? await currentMessage(db, assignmentMessageId)
          : submissionAttemptId
            ? await submissionMessage(db, submissionAttemptId)
            : undefined;
        if (!current || current.to !== message.to) {
          await db.mailDelivery.deleteMany({ where: { id: row.id } });
          continue;
        }
      }
      if (env.MAIL_MODE === "resend") {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          signal: AbortSignal.timeout(10000),
          headers: {
            Authorization: "Bearer " + env.RESEND_API_KEY,
            "Content-Type": "application/json",
            "Idempotency-Key": row.id,
          },
          body: JSON.stringify({ from: env.MAIL_FROM, ...message }),
        });
        if (
          !response.ok ||
          !z.object({ id: z.string().min(1) }).safeParse(await response.json())
            .success
        )
          throw Error("Delivery not confirmed");
      } else {
        const transport = nodemailer.createTransport({
          host: "127.0.0.1",
          port: env.MAILPIT_PORT,
          secure: false,
          connectionTimeout: 5000,
          socketTimeout: 10000,
        });
        const sent = await transport.sendMail({
          from: env.MAIL_FROM,
          ...message,
        });
        if (!sent.accepted.length) throw Error("Local delivery not accepted");
      }
      if (sales) await finishDelivery(db, row.id, "accepted");
      else await db.mailDelivery.deleteMany({ where: { id: row.id } });
    } catch {
      await db.mailDelivery.updateMany({
        where: { id: row.id },
        data: {
          availableAt: new Date(
            Date.now() +
              Math.min(3600000, 5000 * 2 ** Math.min(row.attempts, 10)),
          ),
        },
      });
      logger.warn({ deliveryId: row.id }, "Email delivery scheduled for retry");
    }
  }
}
export async function startMailWorker(db: PrismaClient, env: Environment) {
  const options = queueOptions(env);
  const queue = new Queue("transactional-mail", options);
  await queue.upsertJobScheduler(
    "deliver-pending",
    { every: 5000 },
    { name: "deliver", opts: { removeOnComplete: 10, removeOnFail: 50 } },
  );
  const worker = new Worker(
    "transactional-mail",
    () => deliverPending(db, env),
    options,
  );
  worker.on("error", () => logger.error("Mail worker connection failed"));
  worker.on("failed", () => logger.error("Mail reconciliation failed"));
  return async () => {
    await worker.close();
    await queue.close();
  };
}
