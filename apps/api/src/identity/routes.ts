import { registerWebhook } from "../billing/webhook.js";
import { registerPublicSite } from "./public-site.js";
import type { Redis } from "ioredis";
import {
  listCheckouts,
  requestCheckout,
  checkoutAction,
} from "../billing/checkouts.js";
import { listInvoices, invoiceReceipt } from "../billing/test-invoices.js";
import { listPayments, paymentReceipt } from "../billing/payments.js";
import { PaymentReceipt } from "../billing/receipt.js";
import { billing } from "../billing/overview.js";
import { requestInquiry } from "../billing/enterprise-inquiries.js";
import { startTrial } from "../billing/trials.js";
import { enterpriseTerms } from "../billing/enterprise.js";
import { subscriptionHistory } from "../billing/platform-subscriptions.js";
import { paymentDirectory } from "../billing/platform-payments.js";
import { readPlans, changePlan } from "../billing/catalog.js";
import { platformUsage } from "./platform-usage.js";
import { readPlatformAudit } from "./platform-audit.js";
import { readPlatformSettings, reviseSettings } from "./platform-settings.js";
import { investigate, lookupRecord } from "./platform-support.js";
import { noticeQuery } from "@proctara/contracts";
import { noticeCount, notices, readNotice } from "./notices.js";
import { includedCapabilities } from "./entitlements.js";
import express, { type Request } from "express";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { z } from "zod";
import {
  organizationInput,
  invitationInput,
  membershipInput,
  memberQuery,
} from "@proctara/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import type { createIdentity } from "./auth.js";
import type { liveProgress } from "../assignments/live.js";
import {
  principal,
  workspace,
  provision,
  audit,
  acceptInvitation,
  issueInvitation,
  invitationFields,
  changeMember,
  type Actor,
  type Tx,
} from "./tenancy.js";
import { denied, IdentityError, requireFactor } from "./errors.js";
import { operatorOverview } from "./platform.js";
import { changeOrganizationAccess } from "./organization-access.js";
import {
  organizationDirectory,
  subscriptionDirectory,
  organizationProfile,
} from "./platform-organizations.js";
import { listMembers, memberDetails, removeMember } from "./members.js";
import { registerExports } from "../reports/routes.js";
import { registerOrganizationRoutes } from "./organization-routes.js";
import { registerBankRoutes } from "../assessments/bank-routes.js";
import { registerAssignments } from "../assignments/routes.js";
import { registerDraftRoutes } from "../assessments/routes.js";
import {
  beginAsset,
  assetStatus,
  assetInput,
  currentAssets,
  deleteAsset,
} from "../files/assets.js";
const page = z.strictObject({ after: z.string().max(128).optional() });
function windowOf(req: Request) {
  const { after } = page.parse(req.query);
  return {
    take: 51,
    orderBy: { id: "asc" as const },
    ...(after ? { where: { id: { gt: after } } } : {}),
  };
}
function paged<T extends { id: string }>(items: T[]) {
  return {
    items: items.slice(0, 50),
    next: items.length > 50 ? items[49]?.id : null,
  };
}
export function identityRoutes(
  db: PrismaClient,
  env: Environment,
  auth: ReturnType<typeof createIdentity>,
  live: Pick<
    ReturnType<typeof liveProgress>,
    | "changed"
    | "noticesChanged"
    | "revokeMember"
    | "revokeSession"
    | "revokeOrganization"
  >,
  redis: Redis,
) {
  const router = express.Router();
  router.use(
    [
      "/api/auth",
      "/api/v1/identity",
      "/api/v1/assignments",
      "/api/v1/assessments",
      "/api/v1/question-bank",
    ],
    (req, res, next) => {
      // Replace the inbound header with the address resolved by Express against configured ingress peers.
      delete req.headers["x-proctara-client-ip"];
      if (req.ip) req.headers["x-proctara-client-ip"] = req.ip;
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      if (
        !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
        req.headers.origin !== env.WEB_ORIGIN
      ) {
        next(
          new IdentityError(
            403,
            "ORIGIN_DENIED",
            "Request origin is unavailable.",
          ),
        );
        return;
      }
      next();
    },
  );
  router.all("/api/auth/*splat", toNodeHandler(auth));
  const api = express.Router();
  router.use("/api/v1", api);
  api.patch("/assessments/:id/questions", express.json({ limit: "512kb" }));
  api.use("/assignments", express.json({ limit: "64kb" }));
  api.use("/question-bank", express.json({ limit: "512kb" }));
  registerWebhook(api, db, env);
  api.use(express.json({ limit: "16kb" }));
  registerPublicSite(api, db, redis, env);
  type Operation = (tx: Tx, actor: Actor, request: Request) => Promise<unknown>;
  function route(
    method: "get" | "post" | "patch" | "delete",
    path: string,
    operation: Operation,
    isolationLevel?: "RepeatableRead",
  ) {
    const assessment =
      path.startsWith("/assignments") ||
      path.startsWith("/assessments") ||
      path.startsWith("/question-bank");
    api[method](assessment ? path : "/identity" + path, async (req, res) => {
      const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
      });
      if (!session)
        throw new IdentityError(
          401,
          "SIGN_IN_REQUIRED",
          "Sign in to continue.",
        );
      const result = await db.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM "Session" WHERE id=${session.session.id} FOR UPDATE`;
          const actor = await principal(tx, session.session.id);
          if (
            path.startsWith("/notices") &&
            (req.header("X-Proctara-Workspace") ?? null) !==
              actor.activeOrganizationId
          )
            throw new IdentityError(
              409,
              "CONTEXT_CHANGED",
              "Reload to confirm the active workspace.",
            );
          if (
            (assessment ||
              path.startsWith("/invitations") ||
              path.startsWith("/organization/") ||
              path.startsWith("/cohorts") ||
              path.startsWith("/assets") ||
              path.startsWith("/members") ||
              (path === "/workspace" && method === "patch")) &&
            req.header("X-Proctara-Workspace") !== actor.activeOrganizationId
          )
            throw new IdentityError(
              409,
              "CONTEXT_CHANGED",
              "Reload to confirm the active workspace.",
            );
          return operation(tx, actor, req);
        },
        isolationLevel ? { isolationLevel } : undefined,
      );
      // Release the session lock and commit the receipt access audit before rendering.
      if (result instanceof PaymentReceipt) {
        const pdf = await result.pdf();
        res.attachment(result.filename).type("application/pdf").send(pdf);
        return;
      }
      // Signal only committed commands. Progress refreshes never participate in saves.
      if (
        (method === "post" &&
          (path === "/assignments/:id/alerts/read" ||
            path === "/assignments/:id/signal-reviews")) ||
        (path === "/assignments/mine/:id/attempts" &&
          req.body.action !== "read") ||
        (path === "/assignments/mine/:id/signals" &&
          result &&
          typeof result === "object" &&
          "recorded" in result &&
          result.recorded)
      ) {
        const org = req.header("X-Proctara-Workspace");
        if (org && typeof req.params.id === "string")
          live.changed(org, req.params.id);
      }
      if (path === "/notices/:id/read") live.noticesChanged(session.user.id);
      if (path === accessPath && typeof req.params.id === "string")
        live.revokeOrganization(req.params.id);
      if (
        method === "delete" &&
        path === "/sessions/:id" &&
        typeof req.params.id === "string"
      )
        live.revokeSession(req.params.id);
      // Evict subscriptions only after a successful access change commits.
      if (
        method === "post" &&
        ["/context", "/organizations", "/accept"].includes(path)
      )
        live.revokeSession(session.session.id);
      if (
        (method === "patch" || method === "delete") &&
        path === "/members/:id" &&
        typeof req.params.id === "string"
      )
        live.revokeMember(req.params.id);
      res.json({ data: result });
    });
  }
  registerOrganizationRoutes(route);
  route(
    "get",
    "/organization/billing",
    (tx, actor, req) => {
      z.strictObject({}).parse(req.query);
      return billing(tx, actor, env);
    },
    "RepeatableRead",
  );
  route("post", "/organization/trials", (tx, actor, req) => {
    z.strictObject({}).parse(req.query);
    return startTrial(tx, actor, req.body);
  });
  route("post", "/organization/enterprise-inquiries", (tx, actor, req) => {
    z.strictObject({}).parse(req.query);
    return requestInquiry(tx, actor, env, req.body);
  });
  const payments = "/organization/test-checkouts";
  const empty = z.strictObject({});
  route(
    "get",
    "/organization/payments",
    (tx, actor, req) => listPayments(tx, actor, req.query),
    "RepeatableRead",
  );
  route(
    "get",
    "/organization/payments/:id/receipt",
    (tx, actor, req) => {
      empty.parse(req.query);
      return paymentReceipt(tx, actor, z.uuid().parse(req.params.id));
    },
    "RepeatableRead",
  );
  route(
    "get",
    "/organization/test-invoices",
    (tx, actor, req) => listInvoices(tx, actor, env, req.query),
    "RepeatableRead",
  );
  route("get", "/organization/test-invoices/:id/receipt", (tx, actor, req) => {
    empty.parse(req.query);
    return invoiceReceipt(tx, actor, env, z.uuid().parse(req.params.id));
  });
  route("get", payments, (tx, actor, req) => {
    empty.parse(req.query);
    return listCheckouts(tx, actor, env);
  });
  route("post", payments, (tx, actor, req) => {
    empty.parse(req.query);
    return requestCheckout(tx, actor, env, req.body);
  });
  for (const action of ["open", "verify", "stop"] as const) {
    route("post", payments + "/:id/" + action, (tx, actor, req) => {
      empty.parse(req.query);
      empty.parse(req.body);
      return checkoutAction(
        tx,
        actor,
        env,
        z.uuid().parse(req.params.id),
        action,
      );
    });
  }
  registerExports(route, env);
  registerAssignments(route, env);
  registerDraftRoutes(route);
  registerBankRoutes(route);
  route("post", "/assets", (tx, a, req) =>
    beginAsset(tx, a, env, assetInput.parse(req.body)),
  );
  route("get", "/assets", (tx, a) => currentAssets(tx, a, env));
  route("delete", "/assets/:id", (tx, a, req) =>
    deleteAsset(tx, a, z.uuid().parse(req.params.id)),
  );
  route("get", "/assets/:id", (tx, a, req) =>
    assetStatus(tx, a, env, z.uuid().parse(req.params.id)),
  );
  route("post", "/assets/:id/submit", (tx, a, req) =>
    assetStatus(tx, a, env, z.uuid().parse(req.params.id), true),
  );
  route("get", "/me", async (tx, a, req) => {
    const pagination = windowOf(req);
    const memberships = await tx.membership.findMany({
      ...pagination,
      where: {
        ...pagination.where,
        userId: a.user.id,
        active: true,
        organization: { access: "active" },
      },
      select: {
        id: true,
        role: true,
        organization: { select: { id: true, name: true } },
      },
    });
    return {
      id: a.user.id,
      name: a.user.name,
      email: a.user.email,
      twoFactorEnabled: a.user.twoFactorEnabled,
      secondFactorVerified: a.secondFactorVerified,
      platform: !!a.user.privilege,
      optionalNotices: a.user.optionalNotices,
      activeOrganizationId:
        a.activeOrganizationId &&
        (
          await tx.organization.findUnique({
            where: { id: a.activeOrganizationId },
            select: { access: true },
          })
        )?.access === "active"
          ? a.activeOrganizationId
          : null,
      nextMembership: paged(memberships).next,
      memberships: memberships.slice(0, 50).map((m) => ({
        ...m.organization,
        role: m.role,
      })),
    };
  });
  route("post", "/organizations", async (tx, a, req) => {
    const input = organizationInput.parse(req.body);
    return provision(tx, a, input.name, input.registrationKey);
  });
  route("post", "/context", async (tx, a, req) => {
    const { organizationId } = z
      .strictObject({ organizationId: z.uuid() })
      .parse(req.body);
    await workspace(tx, a, organizationId);
    await tx.session.update({
      where: { id: a.id },
      data: { activeOrganizationId: organizationId },
    });
    return { organizationId };
  });
  route("get", "/workspace", async (tx, a) => {
    const m = await workspace(tx, a, a.activeOrganizationId);
    const org = m.organization;
    return {
      id: org.id,
      name: org.name,
      role: m.role,
      plan: m.role === "admin" ? (org.plan.tier ?? "custom") : null,
      ...(m.role === "admin" &&
        org.subscriptionState === "trial" && { trial: true }),
      capabilities: m.role === "admin" ? includedCapabilities(org.plan) : [],
      requireAdminMfa: org.requireAdminMfa,
      memberCount:
        m.role === "admin"
          ? await tx.membership.count({
              where: { organizationId: org.id, active: true },
            })
          : null,
      memberLimit: m.role === "admin" ? org.plan.memberLimit : null,
    };
  });
  route("patch", "/workspace", async (tx, a, req) => {
    const input = z
      .strictObject({ requireAdminMfa: z.boolean() })
      .parse(req.body);
    const m = await workspace(tx, a, a.activeOrganizationId, true);
    if (!a.user.twoFactorEnabled || !a.secondFactorVerified)
      throw requireFactor();
    await tx.organization.update({
      where: { id: m.organizationId },
      data: input,
    });
    await audit(
      tx,
      a.user.id,
      m.organizationId,
      "organization.security.updated",
      m.organizationId,
    );
    return input;
  });
  route("get", "/members", async (tx, a, req) => {
    return listMembers(tx, a, memberQuery.parse(req.query));
  });
  route("get", "/members/:id", async (tx, a, req) =>
    memberDetails(tx, a, z.uuid().parse(req.params.id)),
  );
  route("delete", "/members/:id", async (tx, a, req) =>
    removeMember(tx, a, z.uuid().parse(req.params.id)),
  );
  route("patch", "/members/:id", async (tx, a, req) =>
    changeMember(
      tx,
      a,
      z.uuid().parse(req.params.id),
      membershipInput.parse(req.body),
    ),
  );
  route("get", "/invitations", async (tx, a, req) => {
    const m = await workspace(tx, a, a.activeOrganizationId, true);
    const pagination = windowOf(req);
    return paged(
      await tx.invitation.findMany({
        ...pagination,
        where: {
          ...pagination.where,
          organizationId: m.organizationId,
          closedAt: null,
        },
        select: invitationFields,
      }),
    );
  });
  route("post", "/invitations", async (tx, a, req) => {
    const input = invitationInput.parse(req.body);
    return issueInvitation(tx, env, a, input.email, input.role);
  });
  route("post", "/invitations/:id/resend", async (tx, a, req) => {
    const m = await workspace(tx, a, a.activeOrganizationId, true);
    const row = await tx.invitation.findFirst({
      where: {
        id: z.uuid().parse(req.params.id),
        organizationId: m.organizationId,
        closedAt: null,
      },
    });
    if (!row) throw denied();
    return issueInvitation(tx, env, a, row.email, row.role, row.id);
  });
  route("delete", "/invitations/:id", async (tx, a, req) => {
    const m = await workspace(tx, a, a.activeOrganizationId, true);
    const id = z.uuid().parse(req.params.id);
    const result = await tx.invitation.updateMany({
      where: { organizationId: m.organizationId, id, closedAt: null },
      data: { closedAt: new Date() },
    });
    if (!result.count) throw denied();
    await audit(tx, a.user.id, m.organizationId, "invitation.revoked", id);
    return { id };
  });
  route("post", "/accept", async (tx, a, req) =>
    acceptInvitation(
      tx,
      a,
      z
        .strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) })
        .parse(req.body).token,
    ),
  );
  route(
    "get",
    "/platform/settings",
    (tx, actor, req) => {
      empty.parse(req.query);
      return readPlatformSettings(tx, actor);
    },
    "RepeatableRead",
  );
  route("post", "/platform/settings/revisions", (tx, actor, req) => {
    empty.parse(req.query);
    return reviseSettings(tx, actor, req.body);
  });
  route(
    "get",
    "/platform/audit",
    (tx, actor, req) => readPlatformAudit(tx, actor, req.query),
    "RepeatableRead",
  );
  route(
    "get",
    "/platform/usage",
    (tx, actor, req) => platformUsage(tx, actor, req.query),
    "RepeatableRead",
  );
  route(
    "get",
    "/platform/plans",
    (tx, actor, req) => readPlans(tx, actor, req.query),
    "RepeatableRead",
  );
  route("post", "/platform/plans/:tier/revisions", (tx, actor, req) => {
    empty.parse(req.query);
    return changePlan(tx, actor, req.params.tier, req.body);
  });
  route(
    "get",
    "/platform/subscriptions",
    (tx, actor, req) => subscriptionDirectory(tx, actor, req.query),
    "RepeatableRead",
  );
  route(
    "get",
    "/platform/payments",
    (tx, actor, req) => paymentDirectory(tx, actor, req.query, env.APP_ENV),
    "RepeatableRead",
  );
  route(
    "get",
    "/platform/organizations",
    (tx, actor, req) => organizationDirectory(tx, actor, req.query),
    "RepeatableRead",
  );
  route(
    "get",
    "/platform/organizations/:id",
    (tx, actor, req) => {
      empty.parse(req.query);
      return organizationProfile(tx, actor, req.params.id);
    },
    "RepeatableRead",
  );
  const supportPath = "/platform/organizations/:id/support";
  route(
    "get",
    supportPath,
    (tx, actor, req) => {
      empty.parse(req.query);
      return investigate(tx, actor, req.params.id, env.APP_ENV);
    },
    "RepeatableRead",
  );
  route(
    "post",
    supportPath + "/lookups",
    (tx, actor, req) => {
      empty.parse(req.query);
      return lookupRecord(tx, actor, req.params.id, req.body);
    },
    "RepeatableRead",
  );
  const accessPath = "/platform/organizations/:id/access";
  route("post", accessPath, (tx, actor, req) => {
    empty.parse(req.query);
    return changeOrganizationAccess(tx, actor, req.params.id, req.body);
  });
  const enterprisePath = "/platform/organizations/:id/enterprise";
  route(
    "get",
    "/platform/organizations/:id/subscriptions",
    (tx, actor, req) =>
      subscriptionHistory(tx, actor, req.params.id, req.query),
    "RepeatableRead",
  );
  route("post", enterprisePath + "/limits", (tx, actor, req) => {
    empty.parse(req.query);
    return enterpriseTerms(tx, actor, req.params.id, {
      body: req.body,
      limits: true,
    });
  });
  route("get", enterprisePath, (tx, actor, req) => {
    empty.parse(req.query);
    return enterpriseTerms(tx, actor, req.params.id);
  });
  route("post", enterprisePath, (tx, actor, req) => {
    empty.parse(req.query);
    return enterpriseTerms(tx, actor, req.params.id, { body: req.body });
  });
  route("get", "/platform", (tx, actor, req) => {
    empty.parse(req.query);
    return operatorOverview(tx, actor);
  });
  route("get", "/sessions", async (tx, a) => {
    const rows = await tx.session.findMany({
      where: { userId: a.user.id, expiresAt: { gt: new Date() } },
      take: 100,
      orderBy: { createdAt: "desc" },
      select: { id: true, createdAt: true, userAgent: true },
    });
    return rows.map((r) => ({ ...r, current: r.id === a.id }));
  });
  route("delete", "/sessions/:id", async (tx, a, req) => {
    const id = z.string().max(128).parse(req.params.id);
    const removed = await tx.session.deleteMany({
      where: { id, userId: a.user.id },
    });
    if (!removed.count) throw denied();
    await audit(tx, a.user.id, null, "session.revoked", id);
    return { id };
  });
  route("get", "/notices/count", noticeCount);
  route("get", "/notices", (tx, a, req) =>
    notices(tx, a, noticeQuery.parse(req.query)),
  );
  route("post", "/notices/:id/read", (tx, a, req) =>
    readNotice(tx, a, z.uuid().parse(req.params.id)),
  );
  route("patch", "/preferences", async (tx, a, req) => {
    const prefs = z
      .strictObject({ optionalNotices: z.boolean() })
      .parse(req.body);
    await tx.user.update({ where: { id: a.user.id }, data: prefs });
    return prefs;
  });
  return router;
}
