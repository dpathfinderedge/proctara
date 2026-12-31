import type { Redis } from "ioredis";
import type { Environment } from "../config.js";
import { liveRelay, liveRoom } from "./live-relay.js";
import { Server } from "socket.io";
import { fromNodeHeaders } from "better-auth/node";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { createIdentity } from "../identity/auth.js";
import { principal, readWorkspace, type Tx } from "../identity/tenancy.js";
import { readAuthor } from "../assessments/drafts.js";
import { visibleNotices } from "../identity/notices.js";
import { denied } from "../identity/errors.js";
import { canMonitor } from "../identity/entitlements.js";

const subscription = z.strictObject({
  assignmentId: z.uuid(),
  organizationId: z.uuid(),
  userId: z.string().min(1).max(255),
});
const accountSubscription = z.strictObject({
  feed: z.literal("notices"),
  userId: subscription.shape.userId,
  organizationId: z.uuid().nullable(),
});
const handshake = z.union([subscription, accountSubscription]);
const noticeRoom = (userId: string) => "notices:" + userId;
export async function noticeSubscription(
  tx: Tx,
  sessionId: string,
  input: z.infer<typeof accountSubscription>,
) {
  const actor = await principal(tx, sessionId);
  if (
    actor.user.id !== input.userId ||
    actor.activeOrganizationId !== input.organizationId
  )
    throw denied();
  const member = input.organizationId
    ? await readWorkspace(tx, actor, input.organizationId)
    : null;
  if (member?.removedAt) throw denied();
  // Workers commit outside this API process. Compare the latest row as well
  // as the count so a new message plus a read cannot cancel each other.
  const userId = actor.user.id;
  const where = visibleNotices(actor);
  const latest = await tx.notice.findFirst({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  const unread = await tx.notice.count({ where: { ...where, readAt: null } });
  return {
    channel: noticeRoom(userId),
    membershipId: member?.id ?? null,
    version: (latest?.id ?? "") + ":" + unread,
  };
}
const room = (organizationId: string, id: string) =>
  "progress:" + organizationId + ":" + id;

export async function progressRoom(
  tx: Tx,
  sessionId: string,
  input: z.infer<typeof subscription>,
) {
  const actor = await principal(tx, sessionId);
  if (
    actor.user.id !== input.userId ||
    actor.activeOrganizationId !== input.organizationId
  )
    throw denied();
  const { scope, org } = await readAuthor(tx, actor);
  if (!canMonitor(org.plan)) throw denied();
  const assignment = await tx.assignment.findFirst({
    where: {
      id: input.assignmentId,
      organizationId: scope.organizationId,
      version: { draft: scope },
    },
    select: { id: true },
  });
  if (!assignment) throw denied();
  return {
    channel: room(scope.organizationId, assignment.id),
    membershipId: scope.ownerId,
  };
}

export function liveProgress(
  db: PrismaClient,
  auth: ReturnType<typeof createIdentity>,
  origin: string,
  redis: Redis,
  environment: Environment["APP_ENV"],
) {
  const io = new Server({
    path: "/api/live",
    addTrailingSlash: false,
    transports: ["websocket"],
    maxHttpBufferSize: 2048,
    connectTimeout: 10000,
    allowRequest: (req, done) => done(null, req.headers.origin === origin),
  });
  const pending = new Map<string, NodeJS.Timeout>();
  const checks = new Map<string, () => void>();
  const relay = liveRelay(redis, environment, (action, channel) => {
    if (action === "revoke") {
      io.in(channel).disconnectSockets(true);
      return;
    }
    function refresh() {
      for (const id of io.sockets.adapter.rooms.get(channel) ?? [])
        checks.get(id)?.();
    }
    if (action === "notice") return refresh();
    if (pending.has(channel) || !io.sockets.adapter.rooms.has(channel)) return;
    pending.set(
      channel,
      setTimeout(() => {
        pending.delete(channel);
        refresh();
      }, 750),
    );
  });
  io.use(async (socket, next) => {
    try {
      const input = handshake.parse(socket.handshake.auth);
      const session = await auth.api.getSession({
        headers: fromNodeHeaders({
          cookie: socket.request.headers.cookie ?? "",
        }),
      });
      if (!session) throw denied();
      const verify = () =>
        db.$transaction(
          async (tx) =>
            "feed" in input
              ? noticeSubscription(tx, session.session.id, input)
              : {
                  ...(await progressRoom(tx, session.session.id, input)),
                  version: null,
                },
          { isolationLevel: "RepeatableRead" },
        );
      const initial = await verify();
      const { channel, membershipId } = initial;
      let version = initial.version;
      if (socket.conn.readyState !== "open") return;
      await socket.join(
        [
          channel,
          "session:" + session.session.id,
          ...(input.organizationId
            ? ["organization:" + input.organizationId]
            : []),
          ...(membershipId ? ["member:" + membershipId] : []),
        ].map(liveRoom),
      );
      let checking = false;
      let dirty = false;
      async function check(changed: boolean) {
        dirty ||= changed;
        if (checking || !socket.connected) return;
        checking = true;
        try {
          const current = await verify();
          if (
            current.channel !== channel ||
            current.membershipId !== membershipId
          )
            throw denied();
          if ((dirty || version !== current.version) && socket.connected)
            socket.emit(
              "feed" in input ? "notices:changed" : "progress:changed",
            );
          version = current.version;
          dirty = false;
        } catch {
          socket.disconnect(true);
        } finally {
          checking = false;
        }
      }
      const timer = setInterval(() => void check(false), 15000);
      checks.set(socket.id, () => void check(true));
      const cleanup = () => {
        clearInterval(timer);
        checks.delete(socket.id);
      };
      socket.once("disconnect", cleanup);
      socket.conn.once("close", cleanup);
      // The connection is a single read-only subscription.
      socket.onAny(() => socket.disconnect(true));
      next();
    } catch {
      next(new Error("Subscription unavailable"));
    }
  });
  return {
    io,
    revokeSession(id: string) {
      relay.send("revoke", "session:" + id);
    },
    revokeMember(id: string) {
      relay.send("revoke", "member:" + id);
    },
    revokeOrganization(id: string) {
      relay.send("revoke", "organization:" + id);
    },
    noticesChanged(userId: string) {
      relay.send("notice", noticeRoom(userId));
    },
    changed(organizationId: string, id: string) {
      relay.send("progress", room(organizationId, id));
    },
    async close() {
      relay.close();
      for (const timer of pending.values()) clearTimeout(timer);
      await io.close();
    },
  };
}
