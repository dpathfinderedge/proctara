import { Server } from "socket.io";
import { fromNodeHeaders } from "better-auth/node";
import { z } from "zod";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { createIdentity } from "../identity/auth.js";
import { principal, type Tx } from "../identity/tenancy.js";
import { author } from "../assessments/drafts.js";
import { denied } from "../identity/errors.js";
import { canMonitor } from "../identity/entitlements.js";

const subscription = z.strictObject({
  assignmentId: z.uuid(),
  organizationId: z.uuid(),
  userId: z.string().min(1).max(255),
});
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
  const { scope, org } = await author(tx, actor);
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
  io.use(async (socket, next) => {
    try {
      const input = subscription.parse(socket.handshake.auth);
      const session = await auth.api.getSession({
        headers: fromNodeHeaders({
          cookie: socket.request.headers.cookie ?? "",
        }),
      });
      if (!session) throw denied();
      const verify = () =>
        db.$transaction((tx) => progressRoom(tx, session.session.id, input));
      const { channel, membershipId } = await verify();
      if (socket.conn.readyState !== "open") return;
      await socket.join([
        channel,
        "session:" + session.session.id,
        "member:" + membershipId,
      ]);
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
          if (dirty && socket.connected) socket.emit("progress:changed");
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
      io.in("session:" + id).disconnectSockets(true);
    },
    revokeMember(id: string) {
      io.in("member:" + id).disconnectSockets(true);
    },
    changed(organizationId: string, id: string) {
      const channel = room(organizationId, id);
      if (pending.has(channel) || !io.sockets.adapter.rooms.has(channel))
        return;
      pending.set(
        channel,
        setTimeout(() => {
          pending.delete(channel);
          for (const socketId of io.sockets.adapter.rooms.get(channel) ?? [])
            checks.get(socketId)?.();
        }, 750),
      );
    },
    async close() {
      for (const timer of pending.values()) clearTimeout(timer);
      await io.close();
    },
  };
}
