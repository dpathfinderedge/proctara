"use client";
import { Button } from "@/components/ui/button";
import { check, listStyles } from "@/components/ui/styles";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cohortPage,
  cohortInput,
  cohortRow,
  learnerPage,
} from "@proctara/contracts";
import type { z } from "zod";
import { command } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { ActionForm } from "./form";
import type { OrganizationProps } from "./organization-panel";
export function Cohorts(props: OrganizationProps) {
  const client = useQueryClient();
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState(false);
  const [after, setAfter] = useState("");
  const [selected, setSelected] = useState<z.infer<typeof cohortRow> | null>(
    null,
  );
  const key = ["cohorts", props.userId, props.organizationId];
  const data = useQuery({
    queryKey: [...key, q, archived, after],
    queryFn: async () =>
      cohortPage.parse(
        await command(
          "cohorts?" +
            new URLSearchParams({
              q,
              archived: String(archived),
              ...(after ? { after } : {}),
            }),
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  const refresh = async () => {
    await client.invalidateQueries({ queryKey: key });
  };
  return (
    <>
      <Card>
        <h2>Organization cohorts</h2>
        <p>
          Group learners for future assignments. Roster changes do not change
          recipients of existing assignments.
        </p>
        <ActionForm
          fields={[{ name: "q", label: "Search cohorts", min: 0, max: 100 }]}
          layout="inline"
          submit="Search cohorts"
          run={async (v) => {
            setQ(v.q ?? "");
            setAfter("");
          }}
        >
          {props.admin && (
            <label>
              <input
                className={check}
                type="checkbox"
                checked={archived}
                onChange={(e) => {
                  setArchived(e.target.checked);
                  setAfter("");
                  setSelected(null);
                }}
              />
              Show archived cohorts
            </label>
          )}
        </ActionForm>
        {data.isPending && <p role="status">Loading cohorts…</p>}
        {data.error && <p role="alert">{data.error.message}</p>}
        {data.data && (
          <>
            <ul className={listStyles}>
              {data.data.items.map((row) => (
                <li key={row.id}>
                  <Button
                    variant="ghost"
                    className="mb-1 -ml-2 px-2 aria-pressed:bg-accent"
                    onClick={() => setSelected(row)}
                    aria-pressed={selected?.id === row.id}
                  >
                    {row.name}
                  </Button>
                  <p>{row.description}</p>
                  <small>
                    {row.memberCount} eligible learners ·{" "}
                    {row.archivedAt ? "Archived" : "Active"}
                  </small>
                </li>
              ))}
            </ul>
            {!data.data.items.length && <p>No cohorts found.</p>}
            {(after || data.data.next) && (
              <div className="mt-5 flex flex-wrap gap-2">
                <Button disabled={!after} onClick={() => setAfter("")}>
                  First page
                </Button>
                <Button
                  disabled={!data.data.next}
                  onClick={() => setAfter(data.data?.next ?? "")}
                >
                  Next cohort page
                </Button>
              </div>
            )}
          </>
        )}
      </Card>
      {props.admin && data.data && (
        <Card>
          <h2>Create cohort</h2>
          <ActionForm
            fields={[
              { name: "name", label: "Cohort name", min: 2, max: 100 },
              { name: "description", label: "Description", min: 0, max: 1000 },
            ]}
            layout="columns"
            submit="Create cohort"
            run={async (v) => {
              await command(
                "cohorts",
                "POST",
                cohortInput.parse(v),
                props.organizationId,
              );
              await refresh();
              return "Cohort created.";
            }}
          />
        </Card>
      )}
      {selected && (
        <CohortDetail
          key={selected.id + String(selected.archivedAt)}
          {...props}
          cohort={selected}
          changed={async () => {
            setSelected(null);
            await refresh();
          }}
        />
      )}
    </>
  );
}
function CohortDetail({
  cohort,
  changed,
  ...props
}: OrganizationProps & {
  cohort: z.infer<typeof cohortRow>;
  changed: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState(false);
  return (
    <Card>
      <h2>{cohort.name}</h2>
      <p>{cohort.description}</p>
      {props.admin && (
        <>
          <ActionForm
            fields={[
              {
                name: "name",
                label: "Rename cohort",
                initial: cohort.name,
                min: 2,
                max: 100,
              },
              {
                name: "description",
                label: "Edit description",
                initial: cohort.description,
                min: 0,
                max: 1000,
              },
            ]}
            layout="columns"
            submit="Save cohort"
            run={async (v) => {
              await command(
                `cohorts/${cohort.id}`,
                "PATCH",
                cohortInput.parse(v),
                props.organizationId,
              );
              await changed();
            }}
          />
          <Button onClick={() => setConfirm(true)}>
            {cohort.archivedAt ? "Restore cohort" : "Archive cohort"}
          </Button>
          {confirm && (
            <div role="group" aria-label="Confirm cohort status">
              <p>
                {cohort.archivedAt
                  ? "Restore this cohort and count it toward your active cohort limit?"
                  : "Archive this cohort? Its roster is preserved, and membership changes will be disabled."}
              </p>
              <ActionForm
                fields={[]}
                submit="Confirm cohort status"
                run={async () => {
                  await command(
                    `cohorts/${cohort.id}`,
                    "PATCH",
                    { archived: !cohort.archivedAt },
                    props.organizationId,
                  );
                  await changed();
                }}
              />
              <Button onClick={() => setConfirm(false)}>Cancel</Button>
            </div>
          )}
        </>
      )}
      <Roster
        {...props}
        cohortId={cohort.id}
        editable={!cohort.archivedAt && props.admin}
      />
    </Card>
  );
}
export function Roster({
  cohortId,
  editable,
  ...props
}: OrganizationProps &
  (
    | { cohortId: string; editable: boolean }
    | { cohortId?: never; editable: false }
  )) {
  const client = useQueryClient();
  const [q, setQ] = useState("");
  const [after, setAfter] = useState("");
  const [browse, setBrowse] = useState(!cohortId);
  const Heading = cohortId ? "h3" : "h2";
  const [selected, setSelected] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const key = ["cohort-roster", props.userId, props.organizationId, cohortId];
  const data = useQuery({
    queryKey: [...key, browse, q, after],
    queryFn: async () =>
      learnerPage.parse(
        await command(
          (browse
            ? "cohorts/eligible-learners"
            : `cohorts/${cohortId}/members`) +
            "?" +
            new URLSearchParams({ q, ...(after ? { after } : {}) }),
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  return (
    <section
      className={cohortId ? "mt-6 border-t border-border pt-6" : undefined}
    >
      <Heading>
        {browse ? "Eligible organization learners" : "Eligible cohort members"}
      </Heading>
      <p>
        Only active, verified learners are eligible. Suspended and removed
        memberships are excluded immediately.
      </p>
      {editable && (
        <Button
          onClick={() => {
            setBrowse(!browse);
            setAfter("");
            setSelected([]);
            setConfirm(false);
          }}
        >
          {browse ? "View cohort roster" : "Find learners to add"}
        </Button>
      )}
      <ActionForm
        fields={[
          {
            name: "q",
            label: "Search learners by name or email",
            min: 0,
            max: 100,
          },
        ]}
        layout="inline"
        submit="Find learners"
        run={async (v) => {
          setQ(v.q ?? "");
          setAfter("");
          setSelected([]);
          setConfirm(false);
        }}
      />
      {data.isPending && <p role="status">Loading learners…</p>}
      {data.error && <p role="alert">{data.error.message}</p>}
      {data.data && (
        <>
          <ul className={listStyles}>
            {data.data.items.map((row) => (
              <li key={row.id}>
                {editable ? (
                  <label className="flex cursor-pointer items-center gap-3">
                    <input
                      className={check}
                      type="checkbox"
                      checked={selected.includes(row.id)}
                      onChange={(e) => {
                        setSelected(
                          e.target.checked
                            ? [...selected, row.id]
                            : selected.filter((id) => id !== row.id),
                        );
                        setConfirm(false);
                      }}
                    />
                    {row.name} · {row.email}
                  </label>
                ) : (
                  <span>
                    {row.name} · {row.email}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {!data.data.items.length && <p>No eligible learners match.</p>}
          {(after || data.data.next) && (
            <div className="mt-5 flex flex-wrap gap-2">
              <Button
                disabled={!after}
                onClick={() => {
                  setAfter("");
                  setSelected([]);
                  setConfirm(false);
                }}
              >
                First page
              </Button>
              <Button
                disabled={!data.data.next}
                onClick={() => {
                  setAfter(data.data?.next ?? "");
                  setSelected([]);
                  setConfirm(false);
                }}
              >
                Next learner page
              </Button>
            </div>
          )}
        </>
      )}
      {editable && selected.length > 0 && (
        <>
          {!browse && !confirm ? (
            <Button onClick={() => setConfirm(true)}>
              Remove selected learners
            </Button>
          ) : (
            <ActionForm
              fields={[]}
              submit={browse ? "Add selected learners" : "Confirm removal"}
              run={async () => {
                await command(
                  `cohorts/${cohortId}/members`,
                  browse ? "POST" : "DELETE",
                  { membershipIds: selected },
                  props.organizationId,
                );
                setSelected([]);
                setConfirm(false);
                await client.invalidateQueries({ queryKey: key });
                await client.invalidateQueries({
                  queryKey: ["cohorts", props.userId, props.organizationId],
                });
                return browse ? "Learners added." : "Learners removed.";
              }}
            />
          )}
          {confirm && (
            <>
              <p>
                Remove {selected.length} learners from this cohort? Existing
                assignment recipients are unchanged.
              </p>
              <Button onClick={() => setConfirm(false)}>Cancel removal</Button>
            </>
          )}
        </>
      )}
    </section>
  );
}
