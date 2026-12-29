"use client";
import { LearnerHome } from "../learner/assessments";
import { Button } from "@/components/ui/button";
import { control, pageStack, toolsRow } from "@/components/ui/styles";
import { useState, useEffect } from "react";
import {
  MailPlus,
  Send,
  Users,
  ShieldCheck,
  ArrowUpRight,
  Building2,
  ClipboardList,
  GraduationCap,
  Layers3,
} from "lucide-react";
import Link from "next/link";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import type { z } from "zod";
import type { meResponse, workspaceResponse } from "@proctara/contracts";
import { announceContextChange, command } from "@/lib/identity";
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
      <h2 className="flex items-center gap-2">
        <MailPlus className="text-primary" size={19} aria-hidden />
        Invitations
      </h2>
      <p>Invite a member to this organization by email.</p>
      <ActionForm
        layout="inline"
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
          <select
            className={control}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          >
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
          <h3 className="mt-6 border-t border-border pt-5">
            Pending invitations
          </h3>
          {!list.data.items.length && (
            <div className="mt-4 flex items-center gap-3 rounded-xl bg-background p-4">
              <Send size={17} className="text-muted-foreground" aria-hidden />
              <p>No pending invitations.</p>
            </div>
          )}
          <ul className="divide-y divide-border [&>li]:py-3">
            {list.data.items.map((i) => (
              <li key={i.id}>
                <strong>{i.email}</strong> · {i.role} ·{" "}
                {new Date(i.expiresAt) <= new Date()
                  ? "Expired"
                  : "Expires " + new Date(i.expiresAt).toLocaleDateString()}
                <div className={toolsRow}>
                  <ActionForm
                    fields={[]}
                    variant="secondary"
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
                    variant="danger"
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
            <Button onClick={() => setAfter(list.data?.next ?? "")}>
              Next page
            </Button>
          )}
          {after && <Button onClick={() => setAfter("")}>First page</Button>}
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
      <div className={pageStack}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h1>{workspace?.name ?? "Your workspaces"}</h1>
            {workspace && (
              <p>
                {workspace.role === "admin"
                  ? "Organization Admin"
                  : workspace.role}{" "}
                {workspace.plan && (
                  <>
                    ·{" "}
                    {workspace.plan.charAt(0).toUpperCase() +
                      workspace.plan.slice(1)}{" "}
                    {workspace.trial ? "trial" : "plan"}
                  </>
                )}
              </p>
            )}
          </div>
          {workspace && (
            <Link
              href="/workspace/dashboard"
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 font-medium text-foreground hover:text-primary"
            >
              View dashboard
              <ArrowUpRight size={16} aria-hidden />
            </Link>
          )}
        </div>
        {workspace?.role === "learner" && (
          <LearnerHome userId={me.id} organizationId={workspace.id} />
        )}
        {workspace && workspace.role === "instructor" && (
          <div className="grid gap-4 sm:grid-cols-3">
            {[
              {
                href: "assessments",
                title: "My assessments",
                Icon: ClipboardList,
                copy: "Write and organize assessment drafts.",
              },
              {
                href: "learners",
                title: "Learner directory",
                Icon: GraduationCap,
                copy: "Find eligible learners in this workspace.",
              },
              {
                href: "cohorts",
                title: "Cohort rosters",
                Icon: Layers3,
                copy: "Review groups on eligible plans.",
              },
            ].map(({ href, title, Icon, copy }) => (
              <Link
                key={href}
                href={"/workspace/" + href}
                className="group rounded-2xl border border-border bg-card p-5 hover:border-primary"
              >
                <div className="mb-5 flex items-center justify-between text-primary">
                  <Icon size={22} />
                  <ArrowUpRight size={16} />
                </div>
                <h2>{title}</h2>
                <p className="mt-1">{copy}</p>
              </Link>
            ))}
          </div>
        )}
        <div className="grid items-start gap-5 lg:grid-cols-3">
          <div
            className={
              workspace?.role === "admin"
                ? "grid min-w-0 gap-5 lg:col-span-2"
                : "contents"
            }
          >
            {workspace?.role === "admin" && (
              <Invitations organizationId={workspace.id} userId={me.id} />
            )}
            {workspace?.role === "admin" && (
              <div className="grid gap-5 sm:grid-cols-2">
                <>
                  <Card className="space-y-2">
                    <h2 className="flex items-center gap-2">
                      <Users size={18} className="text-primary" aria-hidden />
                      Plan and usage
                    </h2>
                    <p className="font-medium tabular-nums">
                      {workspace.memberCount} active{" "}
                      {workspace.memberCount === 1 ? "member" : "members"}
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
                    <h2 className="flex items-center gap-2">
                      <ShieldCheck
                        size={18}
                        className="text-primary"
                        aria-hidden
                      />
                      Workspace security
                    </h2>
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
              </div>
            )}
          </div>
          <div
            className={
              workspace?.role === "admin"
                ? "grid gap-5"
                : "grid gap-5 lg:col-span-3"
            }
          >
            {me.memberships.length > 0 && (
              <div
                id="switch-organization"
                className="scroll-mt-6 rounded-2xl border border-border bg-card p-5"
              >
                <h2 className="flex items-center gap-2">
                  <Building2 size={18} className="text-primary" aria-hidden />
                  Switch organization
                </h2>
                <ActionForm
                  fields={[]}
                  variant="secondary"
                  submit="Open workspace"
                  run={async () => {
                    await command("context", "POST", {
                      organizationId: selected,
                    });
                    if (selected !== workspace?.id) announceContextChange();
                    client.clear();
                    location.assign("/workspace");
                  }}
                >
                  <div className="grid min-w-0 gap-1.5">
                    <label htmlFor="organization-switcher">Organization</label>
                    <select
                      className={control}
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
                  </div>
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
              </div>
            )}
            {!workspace && (
              <p>
                Select a workspace, open the invitation from your email, or
                create an organization.
              </p>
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
                  announceContextChange();
                  location.assign("/workspace");
                }}
              />
            </details>
          </div>
        </div>
      </div>
    </QueryClientProvider>
  );
}
