import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";
export const auth = createAuthClient({ plugins: [twoFactorClient()] });
export const contextChannel = "proctara-context";
export function announceContextChange() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(contextChannel);
  channel.postMessage("changed");
  channel.close();
}
export class AccessError extends Error {}
export class RetryAfterError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly seconds: number,
  ) {
    super(message);
  }
}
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
  if (!response.ok) {
    const message =
      typeof result.error?.message === "string"
        ? result.error.message
        : "Request failed.";
    if (response.status === 401 || response.status === 403)
      throw new AccessError(message);
    if (response.status === 429 && typeof result.error?.code === "string") {
      const delay = response.headers.get("Retry-After");
      if (delay && /^[1-9][0-9]{0,5}$/.test(delay))
        throw new RetryAfterError(message, result.error.code, Number(delay));
    }
    throw new Error(message);
  }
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
  announceContextChange();
  location.assign(
    sessionStorage.getItem("proctara.invitation") ? "/join" : "/workspace",
  );
}
