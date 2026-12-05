"use client";
import { useState, useEffect } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import type { z } from "zod";
import type { meResponse, workspaceResponse } from "@proctara/contracts";
import { command } from "@/lib/identity";
import { ActionForm } from "./form";
import { Card } from "@/components/ui/card";
type Me = z.infer<typeof meResponse>;
type Workspace = z.infer<typeof workspaceResponse>;
type Invitation = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
};
type Page<T> = { items: T[]; next: string | null };
function Invitations({
  userId,
  organizationId,
}: {
  userId: string;
  organizationId: string;
}) {
  const [after, setAfter] = useState("");
  const [version, setVersion] = useState(0);
  const [role, setRole] = useState("learner");
  const list = useQuery({
    queryKey: ["invitations", userId, organizationId, after, version],
    queryFn: () =>
      command<Page<Invitation>>(
        "invitations" + (after ? "?after=" + encodeURIComponent(after) : ""),
        "GET",
        undefined,
        organizationId,
      ),
    retry: false,
  });
  return (
    <Card>
      <h2>Invitations</h2>
      <ActionForm
        fields={[{ name: "email", label: "Invitee email", type: "email" }]}
        submit="Send invitation"
        run={async (d) => {
          await command(
            "invitations",
            "POST",
            { email: d.email, role },
            organizationId,
          );
          setVersion((v) => v + 1);
          return "Invitation queued for delivery.";
        }}
      >
        <label>
          Organization role
          <select value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="learner">Learner</option>
            <option value="instructor">Instructor</option>
            <option value="admin">Organization Admin</option>
          </select>
        </label>
      </ActionForm>
      {list.isLoading && <p role="status">Loading invitations…</p>}
      {list.error && <p role="alert">{list.error.message}</p>}
      {list.data && (
        <>
          <h3>Pending invitations</h3>
          {!list.data.items.length && <p>No pending invitations.</p>}
          <ul>
            {list.data.items.map((i) => (
              <li key={i.id}>
                <strong>{i.email}</strong> · {i.role} ·{" "}
                {new Date(i.expiresAt) <= new Date()
                  ? "Expired"
                  : "Expires " + new Date(i.expiresAt).toLocaleDateString()}
                <div className="entry-links">
                  <ActionForm
                    fields={[]}
                    submit="Resend"
                    run={async () => {
                      await command(
                        "invitations/" + i.id + "/resend",
                        "POST",
                        {},
                        organizationId,
                      );
                      setVersion((v) => v + 1);
                      return "Invitation renewed.";
                    }}
                  />
                  <ActionForm
                    fields={[]}
                    submit="Revoke"
                    run={async () => {
                      await command(
                        "invitations/" + i.id,
                        "DELETE",
                        undefined,
                        organizationId,
                      );
                      setVersion((v) => v + 1);
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
          {list.data.next && (
            <button onClick={() => setAfter(list.data?.next ?? "")}>
              Next page
            </button>
          )}
          {after && <button onClick={() => setAfter("")}>First page</button>}
        </>
      )}
    </Card>
  );
}
export function WorkspacePanel({
  me,
  workspace,
}: {
  me: Me;
  workspace: Workspace | null;
}) {
  const [client] = useState(() => new QueryClient());
  const [name, setName] = useState("");
  const [memberships, setMemberships] = useState(() =>
    workspace && !me.memberships.some((item) => item.id === workspace.id)
      ? [
          { id: workspace.id, name: workspace.name, role: workspace.role },
          ...me.memberships,
        ]
      : me.memberships,
  );
  const [nextMembership, setNextMembership] = useState(me.nextMembership);
  const [selected, setSelected] = useState(
    workspace?.id ?? me.memberships[0]?.id ?? "",
  );
  useEffect(
    () => setName(sessionStorage.getItem("proctara.organization") ?? ""),
    [],
  );
  return (
    <QueryClientProvider client={client}>
      <div className="identity-stack">
        <h1>{workspace?.name ?? "Your workspaces"}</h1>
        {workspace && (
          <p>
            {workspace.role === "admin" ? "Organization Admin" : workspace.role}{" "}
            {workspace.plan && (
              <>· {workspace.plan === "free" ? "Free plan" : workspace.plan}</>
            )}
          </p>
        )}
        {me.memberships.length > 0 && (
          <Card>
            <h2>Switch organization</h2>
            <ActionForm
              fields={[]}
              submit="Open workspace"
              run={async () => {
                await command("context", "POST", { organizationId: selected });
                client.clear();
                location.assign("/workspace");
              }}
            >
              <label htmlFor="organization-switcher">Organization</label>
              <select
                id="organization-switcher"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {memberships.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.role}
                  </option>
                ))}
              </select>
            </ActionForm>
            {nextMembership && (
              <ActionForm
                fields={[]}
                submit="Load more organizations"
                run={async () => {
                  const next = await command<Me>(
                    "me?after=" + encodeURIComponent(nextMembership),
                  );
                  if (next.id !== me.id) {
                    location.reload();
                    return;
                  }
                  setMemberships((items) => [
                    ...items,
                    ...next.memberships.filter(
                      (item) =>
                        !items.some((existing) => existing.id === item.id),
                    ),
                  ]);
                  setNextMembership(next.nextMembership);
                }}
              />
            )}
          </Card>
        )}
        {!workspace && (
          <p>
            Select a workspace, open the invitation from your email, or create
            an organization.
          </p>
        )}
        {workspace?.role === "admin" && (
          <>
            <Invitations organizationId={workspace.id} userId={me.id} />
            <Card>
              <h2>Plan and usage</h2>
              <p>
                {workspace.memberCount} active members
                {workspace.memberLimit === null
                  ? ""
                  : " of " + workspace.memberLimit}
              </p>
              <p>
                Cohort management is{" "}
                {workspace.capabilities.includes("cohortManagement")
                  ? "included"
                  : "unavailable on this plan"}
                .
              </p>
            </Card>
            <Card>
              <h2>Workspace security</h2>
              <p>
                Administrator two-factor authentication is{" "}
                {workspace.requireAdminMfa ? "required" : "optional"}.
              </p>
              <ActionForm
                fields={[]}
                submit={
                  workspace.requireAdminMfa
                    ? "Make 2FA optional"
                    : "Require admin 2FA"
                }
                run={async () => {
                  await command(
                    "workspace",
                    "PATCH",
                    { requireAdminMfa: !workspace.requireAdminMfa },
                    workspace.id,
                  );
                  location.reload();
                }}
              />
            </Card>
          </>
        )}
        <details open={!me.memberships.length}>
          <summary>Create an organization</summary>
          <ActionForm
            key={name}
            fields={[
              {
                name: "name",
                label: "Organization name",
                min: 2,
                max: 100,
                initial: name,
              },
            ]}
            submit="Create Free workspace"
            run={async (d) => {
              const key = "proctara.registration." + me.id;
              const registrationKey =
                sessionStorage.getItem(key) ?? crypto.randomUUID();
              sessionStorage.setItem(key, registrationKey);
              await command("organizations", "POST", {
                name: d.name,
                registrationKey,
              });
              sessionStorage.removeItem(key);
              sessionStorage.removeItem("proctara.organization");
              location.assign("/workspace");
            }}
          />
        </details>
      </div>
    </QueryClientProvider>
  );
}
