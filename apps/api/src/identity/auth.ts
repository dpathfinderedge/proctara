import { betterAuth } from "better-auth";
import { prismaAdapter } from "@better-auth/prisma-adapter";
import { twoFactor } from "better-auth/plugins";
import { createAuthMiddleware, APIError } from "better-auth/api";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { enqueueMail } from "./mail.js";
export function createIdentity(db: PrismaClient, env: Environment) {
  const deliver = async (to: string, subject: string, text: string) => {
    await enqueueMail(db, env.AUTH_SECRET, { to, subject, text });
  };
  return betterAuth({
    appName: "Proctara",
    baseURL: env.WEB_ORIGIN,
    secret: env.AUTH_SECRET,
    trustedOrigins: [env.WEB_ORIGIN],
    database: prismaAdapter(db, { provider: "postgresql", transaction: true }),
    advanced: {
      ipAddress: { ipAddressHeaders: ["x-proctara-client-ip"] },
      useSecureCookies: env.WEB_ORIGIN.startsWith("https://"),
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    session: {
      cookieCache: { enabled: false },
      additionalFields: {
        activeOrganizationId: {
          type: "string",
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) =>
        deliver(
          user.email,
          "Reset your Proctara password",
          "Open this link to reset your password.\n\n" + url,
        ),
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user, url }) =>
        deliver(
          user.email,
          "Verify your Proctara email",
          "Verify ownership of this address to continue.\n\n" + url,
        ),
    },
    rateLimit: { enabled: true, storage: "database" },
    plugins: [twoFactor({ issuer: "Proctara" })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.body?.trustDevice === true)
          throw new APIError("BAD_REQUEST", {
            message: "Device trust is unavailable.",
          });
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (
          ![
            "/two-factor/verify-totp",
            "/two-factor/verify-backup-code",
          ].includes(ctx.path)
        )
          return;
        const result = ctx.context.returned;
        if (
          !result ||
          typeof result !== "object" ||
          !("token" in result) ||
          typeof result.token !== "string"
        )
          return;
        const token = ctx.context.newSession?.session.token ?? result.token;
        await db.session.updateMany({
          where: { token, user: { twoFactorEnabled: true } },
          data: { secondFactorVerified: true },
        });
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({
            data: { ...user, email: user.email.trim().toLowerCase() },
          }),
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = await db.user.findUnique({
              where: { id: session.userId },
              select: {
                disabled: true,
                memberships: {
                  where: { active: true, organization: { access: "active" } },
                  take: 2,
                  select: { organizationId: true },
                },
              },
            });
            if (user?.disabled)
              throw new APIError("FORBIDDEN", {
                message: "Account unavailable.",
              });
            const membership =
              user?.memberships.length === 1 ? user.memberships[0] : undefined;
            return {
              data: {
                ...session,
                ...(membership
                  ? { activeOrganizationId: membership.organizationId }
                  : {}),
              },
            };
          },
        },
      },
    },
  });
}
export type Identity = ReturnType<typeof createIdentity>;
