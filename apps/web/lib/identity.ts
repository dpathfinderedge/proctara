import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
export const auth = createAuthClient({ plugins: [twoFactorClient()] });
export async function command<T>(
  path: string,
  method = "GET",
  body?: unknown,
  workspace?: string,
): Promise<T> {
  return apiRequest("identity/" + path, method, body, workspace);
}
export async function apiRequest<T>(
  path: string,
  method: string,
  body: unknown,
  workspace?: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/v1/" + path, {
    method,
    ...(signal ? { signal } : {}),
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      ...(workspace ? { "X-Proctara-Workspace": workspace } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok)
    throw new Error(
      typeof result.error?.message === "string"
        ? result.error.message
        : "Request failed.",
    );
  return result.data;
}
export function checked<T>(reply: {
  data: T;
  error: { message?: string | undefined } | null;
}): NonNullable<T> {
  if (reply.error || !reply.data)
    throw Error(reply.error?.message ?? "The request could not be completed.");
  return reply.data;
}
export function continueToWorkspace() {
  location.assign(
    sessionStorage.getItem("proctara.invitation") ? "/join" : "/workspace",
  );
}
