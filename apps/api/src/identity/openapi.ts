import { z } from "zod";
import {
  organizationInput,
  invitationInput,
  membershipInput,
  meResponse,
  workspaceResponse,
  errorResponse,
  memberListResponse,
  memberDetailResponse,
} from "@proctara/contracts";
const id = z.object({ id: z.string() });
const org = z.object({ organizationId: z.string() });
const invite = z.object({
  id: z.string(),
  role: z.enum(["admin", "instructor", "learner"]),
  email: z.email(),
  expiresAt: z.string(),
  closedAt: z.string().nullable(),
});
const page = (row: z.ZodType) =>
  z.object({ items: z.array(row), next: z.string().nullable() });
const routes: [string, string, string, z.ZodType, z.ZodType?][] = [
  ["me", "get", "Current account and memberships", meResponse],
  [
    "organizations",
    "post",
    "Create or resume a Free organization",
    z.object({ id: z.string(), name: z.string(), plan: z.string() }),
    organizationInput,
  ],
  ["context", "post", "Select a verified membership", org, org],
  ["workspace", "get", "Active workspace and entitlement", workspaceResponse],
  [
    "workspace",
    "patch",
    "Set administrator MFA policy",
    z.object({ requireAdminMfa: z.boolean() }),
    z.object({ requireAdminMfa: z.boolean() }),
  ],
  ["invitations", "get", "Pending workspace invitations", page(invite)],
  ["invitations", "post", "Issue an invitation", invite, invitationInput],
  ["invitations/{id}/resend", "post", "Renew an invitation", invite],
  ["invitations/{id}", "delete", "Cancel an invitation", id],
  [
    "accept",
    "post",
    "Accept invitation with matching verified email",
    org,
    z.object({ token: z.string() }),
  ],
  ["members", "get", "List workspace members", memberListResponse],
  [
    "members/{id}",
    "get",
    "Member details and recent membership activity",
    memberDetailResponse,
  ],
  ["members/{id}", "delete", "Remove membership while retaining history", id],
  [
    "members/{id}",
    "patch",
    "Change membership role or status",
    z.object({ id: z.string(), active: z.boolean(), role: z.string() }),
    membershipInput,
  ],
  [
    "platform",
    "get",
    "Verify operator privilege and session second factor",
    z.object({ name: z.string() }),
  ],
  [
    "sessions",
    "get",
    "List own active sessions",
    z.array(
      z.object({
        id: z.string(),
        createdAt: z.string(),
        userAgent: z.string().nullable(),
        current: z.boolean(),
      }),
    ),
  ],
  ["sessions/{id}", "delete", "Revoke own session", id],
  [
    "notices",
    "get",
    "Account notifications",
    page(
      z.object({
        id: z.string(),
        message: z.string(),
        readAt: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
  ],
  ["notices/{id}/read", "post", "Mark own notification read", id],
  [
    "preferences",
    "patch",
    "Set optional notifications",
    z.object({ optionalNotices: z.boolean() }),
    z.object({ optionalNotices: z.boolean() }),
  ],
];
const json = (schema: z.ZodType) => ({
  "application/json": { schema: z.toJSONSchema(schema, { io: "input" }) },
});
export const identityPaths: Record<string, Record<string, unknown>> = {};
for (const [path, method, summary, output, input] of routes) {
  const key = "/api/v1/identity/" + path;
  const ops = (identityPaths[key] ??= {});
  const parameters = [];
  if (path.includes("{id}"))
    parameters.push({
      name: "id",
      in: "path",
      required: true,
      schema: { type: "string" },
    });
  if (
    path.startsWith("invitations") ||
    path.startsWith("members") ||
    (path === "workspace" && method === "patch")
  )
    parameters.push({
      name: "X-Proctara-Workspace",
      in: "header",
      required: true,
      schema: { type: "string" },
    });
  if (
    method === "get" &&
    ["me", "invitations", "members", "notices"].includes(path)
  )
    parameters.push({
      name: "after",
      in: "query",
      required: false,
      schema: { type: "string" },
    });
  if (path === "members" && method === "get") {
    for (const name of ["q", "role", "status"])
      parameters.push({
        name,
        in: "query",
        required: false,
        schema: { type: "string" },
      });
  }
  ops[method] = {
    summary,
    description:
      "Requires a live, verified Better Auth cookie session. Mutations require the exact web Origin.",
    parameters,
    ...(input ? { requestBody: { required: true, content: json(input) } } : {}),
    responses: {
      200: {
        description: "Success",
        content: json(z.object({ data: output })),
      },
      default: {
        description: "Application error",
        content: json(errorResponse),
      },
    },
  };
}
