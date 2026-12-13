"use client";
import { Button } from "@/components/ui/button";
import { control, pageStack, toolsRow } from "@/components/ui/styles";
import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  memberListResponse,
  memberDetailResponse,
  orgRole,
} from "@proctara/contracts";
import type { z } from "zod";
import { command } from "@/lib/identity";
import { ActionForm } from "./form";
import { Card } from "@/components/ui/card";
type Props = {
  userId: string;
  email: string;
  organizationId: string;
  organizationName: string;
  memberId?: string | undefined;
};
type Member = z.infer<typeof memberDetailResponse>["member"];
const roleNames = {
  admin: "Organization Admin",
  instructor: "Instructor",
  learner: "Learner",
};
function status(member: Member) {
  return member.removedAt ? "Removed" : member.active ? "Active" : "Suspended";
}
function List({ organizationId, userId }: Props) {
  const [filters, setFilters] = useState({ q: "", role: "", status: "" });
  const [role, setRole] = useState("");
  const [state, setState] = useState("");
  const [after, setAfter] = useState("");
  const params = new URLSearchParams(
    Object.entries({ ...filters, after }).filter(([, value]) => !!value),
  );
  const list = useQuery({
    queryKey: ["members", userId, organizationId, filters, after],
    queryFn: async () =>
      memberListResponse.parse(
        await command("members?" + params, "GET", undefined, organizationId),
      ),
    retry: false,
  });
  const data = list.data;
  return (
    <>
      <Card>
        <h2>Find members</h2>
        <ActionForm
          fields={[
            { name: "q", label: "Search name or email", min: 0, max: 100 },
          ]}
          layout="inline"
          submit="Apply filters"
          run={async (data) => {
            setFilters({ q: data.q ?? "", role, status: state });
            setAfter("");
          }}
        >
          <label>
            Role
            <select
              className={control}
              value={role}
              onChange={(e) => setRole(e.target.value)}
            >
              <option value="">All roles</option>
              {Object.entries(roleNames).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Membership status
            <select
              className={control}
              value={state}
              onChange={(e) => setState(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="removed">Removed</option>
            </select>
          </label>
        </ActionForm>
        <p>
          Pending invitations are managed in the{" "}
          <Link href="/workspace">workspace</Link>.
        </p>
      </Card>
      {list.isPending && <p role="status">Loading members…</p>}
      {list.error && (
        <div role="alert">
          <p>{list.error.message}</p>
          <Button onClick={() => void list.refetch()}>Retry</Button>
        </div>
      )}
      {data && (
        <>
          <div
            className="grid gap-3 sm:grid-cols-3"
            aria-label="Active members by role"
          >
            {Object.entries(roleNames).map(([key, label]) => (
              <Card
                key={key}
                className="flex items-center justify-between gap-3 [&>h2]:text-sm [&>h2]:text-muted-foreground"
              >
                <h2>{label}</h2>
                <strong className="text-xl font-semibold tabular-nums">
                  {data.roles[orgRole.parse(key)]}
                </strong>
              </Card>
            ))}
          </div>
          <Card>
            <h2>Members</h2>
            <p>
              {data.total} matching {data.total === 1 ? "member" : "members"}
            </p>
            {!data.items.length ? (
              <p>No members match these filters.</p>
            ) : (
              <ul className="mt-4 divide-y divide-border [&>li]:flex [&>li]:flex-wrap [&>li]:items-center [&>li]:justify-between [&>li]:gap-3 [&>li]:py-4">
                {data.items.map((member) => (
                  <li key={member.id}>
                    <div className="flex min-w-0 basis-full items-center gap-3 sm:flex-1">
                      <span
                        className="grid size-10 shrink-0 place-items-center rounded-full bg-accent font-semibold text-primary"
                        aria-hidden
                      >
                        {member.user.name.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <Link href={"/workspace/members/" + member.id}>
                          {member.user.name}
                        </Link>
                        <p className="text-xs">{member.user.email}</p>
                      </div>
                    </div>
                    <div className="pl-13 sm:pl-0">
                      <span className="text-xs font-medium">
                        {roleNames[member.role]}
                      </span>
                      <span
                        className={
                          member.active && !member.removedAt
                            ? "ml-3 rounded-md bg-success-soft px-2 py-1 text-xs font-medium text-success"
                            : "ml-3 rounded-md bg-destructive-soft px-2 py-1 text-xs font-medium text-destructive"
                        }
                      >
                        {status(member)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className={toolsRow}>
              {after && (
                <Button onClick={() => setAfter("")}>First page</Button>
              )}
              {data.next && (
                <Button onClick={() => setAfter(data.next ?? "")}>
                  Next page
                </Button>
              )}
            </div>
          </Card>
        </>
      )}
    </>
  );
}
type Change = {
  title: string;
  description: string;
  method: "PATCH" | "DELETE";
  body?: { role?: z.infer<typeof orgRole>; active?: boolean };
};
function Editor({
  member,
  activity,
  props,
}: {
  member: Member;
  activity: z.infer<typeof memberDetailResponse>["activity"];
  props: Props;
}) {
  const [role, setRole] = useState(member.role);
  const [pending, setPending] = useState<Change | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const client = useQueryClient();
  useEffect(() => {
    if (pending) dialog.current?.showModal();
    else dialog.current?.close();
  }, [pending]);
  return (
    <>
      <Card>
        <h2>{member.user.name}</h2>
        <p className="text-xs">{member.user.email}</p>
        <p>
          {roleNames[member.role]} · {status(member)}
        </p>
        <p>Joined {new Date(member.createdAt).toLocaleDateString()}</p>
        {member.removedAt && (
          <p>
            Removed {new Date(member.removedAt).toLocaleDateString()}. A fresh
            invitation is required to rejoin.
          </p>
        )}
        {!member.removedAt && (
          <>
            <ActionForm
              fields={[]}
              submit="Review role change"
              run={async () => {
                if (role === member.role)
                  return "This member already has that role.";
                setPending({
                  title: "Change role",
                  description:
                    "Change " +
                    member.user.name +
                    " from " +
                    roleNames[member.role] +
                    " to " +
                    roleNames[role] +
                    "? Their workspace permissions change immediately.",
                  method: "PATCH",
                  body: { role },
                });
              }}
            >
              <label>
                Organization role
                <select
                  className={control}
                  value={role}
                  onChange={(e) => setRole(orgRole.parse(e.target.value))}
                >
                  {Object.entries(roleNames).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </ActionForm>
            <div className={toolsRow}>
              <Button
                onClick={() =>
                  setPending({
                    title: member.active
                      ? "Suspend member"
                      : "Reactivate member",
                    description: member.active
                      ? "Suspend " +
                        member.user.name +
                        "? Access to this organization stops immediately. Other organizations remain available."
                      : "Reactivate " +
                        member.user.name +
                        "? This uses an active member seat.",
                    method: "PATCH",
                    body: { active: !member.active },
                  })
                }
              >
                {member.active ? "Suspend member" : "Reactivate member"}
              </Button>
              <Button
                variant="danger"
                onClick={() =>
                  setPending({
                    title: "Remove member",
                    description:
                      "Remove " +
                      member.user.name +
                      " from this organization? Access stops immediately. Membership history remains and rejoining requires a new invitation.",
                    method: "DELETE",
                  })
                }
              >
                Remove member
              </Button>
            </div>
          </>
        )}
      </Card>
      <Card>
        <h2>Recent membership activity</h2>
        {!activity.length && <p>No changes recorded.</p>}
        <ul>
          {activity.map((event) => (
            <li key={event.id}>
              {event.action === "membership.removed"
                ? "Membership removed"
                : "Role or status updated"}{" "}
              · {new Date(event.createdAt).toLocaleString()}
            </li>
          ))}
        </ul>
        <p>Showing the latest 20 changes.</p>
      </Card>
      <dialog
        ref={dialog}
        className="m-auto max-h-[90dvh] w-[min(32rem,90vw)] overflow-auto rounded-2xl border border-border bg-card p-6 text-foreground shadow-xl backdrop:bg-slate-950/50"
        aria-labelledby="member-confirm-title"
        onCancel={() => setPending(null)}
        onClose={() => setPending(null)}
      >
        {pending && (
          <>
            <h2 id="member-confirm-title">{pending.title}</h2>
            <p>{pending.description}</p>
            <ActionForm
              fields={[]}
              variant={pending.method === "DELETE" ? "danger" : "primary"}
              submit="Confirm change"
              run={async () => {
                await command(
                  "members/" + member.id,
                  pending.method,
                  pending.body,
                  props.organizationId,
                );
                if (member.user.email === props.email) {
                  location.assign("/workspace");
                  return;
                }
                await client.invalidateQueries({
                  queryKey: ["members", props.userId, props.organizationId],
                });
                setPending(null);
              }}
            />
            <Button onClick={() => setPending(null)}>Cancel</Button>
          </>
        )}
      </dialog>
    </>
  );
}
function Detail(props: Props) {
  const detail = useQuery({
    queryKey: [
      "members",
      props.userId,
      props.organizationId,
      "detail",
      props.memberId,
    ],
    queryFn: async () =>
      memberDetailResponse.parse(
        await command(
          "members/" + props.memberId,
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
    retry: false,
  });
  return (
    <>
      <Link href="/workspace/members">Back to members</Link>
      {detail.isPending && <p role="status">Loading member…</p>}
      {detail.error && (
        <div role="alert">
          <p>{detail.error.message}</p>
          <Button onClick={() => void detail.refetch()}>Retry</Button>
        </div>
      )}
      {detail.data && (
        <Editor
          key={detail.data.member.role + status(detail.data.member)}
          member={detail.data.member}
          activity={detail.data.activity}
          props={props}
        />
      )}
    </>
  );
}
export function MemberAdmin(props: Props) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <div className={pageStack}>
        <div>
          <p>{props.organizationName}</p>
          <h1>{props.memberId ? "Member details" : "Members"}</h1>
        </div>
        {props.memberId ? <Detail {...props} /> : <List {...props} />}
      </div>
    </QueryClientProvider>
  );
}
