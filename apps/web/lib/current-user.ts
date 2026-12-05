import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { meResponse, workspaceResponse } from "@proctara/contracts";
import { z } from "zod";
export async function protectedRead<T>(path: string, schema: z.ZodType<T>) {
  const incoming = await headers();
  const response = await fetch(
    new URL("/api/v1/identity/" + path, process.env.API_ORIGIN),
    {
      headers: { cookie: incoming.get("cookie") ?? "" },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    },
  );
  if (response.status === 401) redirect("/login");
  const result = await response.json();
  if (response.status === 403) {
    if (path !== "workspace" && result.error?.code === "SECOND_FACTOR_REQUIRED")
      redirect("/account?factor=required");
    return null;
  }
  if (!response.ok) throw Error("The identity service is unavailable.");
  return schema.parse(result.data);
}
export async function currentUser() {
  const user = await protectedRead("me", meResponse);
  if (!user) redirect("/login");
  return user;
}
export function currentWorkspace() {
  return protectedRead("workspace", workspaceResponse);
}
