"use client";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import {
  draftCreate,
  draftPage,
  draftRow,
  draftEdit,
} from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { ActionForm } from "../identity/form";

type Draft = z.infer<typeof draftRow>;
type Selection = { draft: Draft; mode: "edit" | "archive" | "delete" };
export function Drafts({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) {
  const cache = useQueryClient();
  const [archived, setArchived] = useState(false);
  const [q, setQ] = useState("");
  const [after, setAfter] = useState("");
  const [selection, select] = useState<Selection | null>(null);
  const [notice, setNotice] = useState("");
  const key = ["assessments", organizationId, userId];
  const list = useQuery({
    queryKey: [...key, archived, q, after],
    queryFn: async () =>
      draftPage.parse(
        await apiRequest(
          "assessments?" +
            new URLSearchParams({
              archived: String(archived),
              q,
              ...(after ? { after } : {}),
            }),
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  async function finish(message: string) {
    await cache.invalidateQueries({ queryKey: key });
    select(null);
    setNotice(message);
  }
  if (selection) {
    const { draft, mode } = selection;
    const path = "assessments/" + draft.id;
    if (mode === "edit")
      return (
        <Editor
          draft={draft}
          cancel={() => select(null)}
          save={async (input) => {
            draftRow.parse(
              await apiRequest(path, "PATCH", input, organizationId),
            );
            await finish("Draft saved.");
          }}
        />
      );
    return (
      <Card>
        <h2>
          {mode === "archive" ? "Archive" : "Delete"} “{draft.title}”?
        </h2>
        <p>
          {mode === "archive"
            ? "The draft will remain in your read-only archive."
            : "This unused draft will be permanently deleted."}
        </p>
        <ActionForm
          fields={[]}
          submit={mode === "archive" ? "Confirm archive" : "Confirm deletion"}
          run={async () => {
            await apiRequest(
              path + (mode === "archive" ? "/archive" : ""),
              mode === "archive" ? "POST" : "DELETE",
              { revision: draft.revision },
              organizationId,
            );
            await finish(
              mode === "archive" ? "Draft archived." : "Draft deleted.",
            );
          }}
        />
        <button onClick={() => select(null)}>Cancel</button>
      </Card>
    );
  }
  return (
    <>
      {notice && <p role="status">{notice}</p>}
      {!archived && (
        <Card>
          <h2>New assessment</h2>
          <p>
            Start with your organization’s timing and shuffle settings. Only you
            can edit your drafts.
          </p>
          <ActionForm
            fields={[
              { name: "title", label: "Assessment title", min: 1, max: 160 },
            ]}
            submit="Create draft"
            run={async (v) => {
              const draft = draftRow.parse(
                await apiRequest(
                  "assessments",
                  "POST",
                  draftCreate.parse(v),
                  organizationId,
                ),
              );
              setQ("");
              setAfter("");
              setNotice("");
              select({ draft, mode: "edit" });
              await cache.invalidateQueries({ queryKey: key });
            }}
          />
        </Card>
      )}
      <Card>
        <div className="draft-tools">
          <h2>{archived ? "Archived drafts" : "Drafts"}</h2>
          <button
            className="draft-secondary"
            onClick={() => {
              setArchived(!archived);
              setAfter("");
              setNotice("");
            }}
          >
            {archived ? "View drafts" : "View archive"}
          </button>
        </div>
        <ActionForm
          fields={[
            {
              name: "q",
              label: "Search by title",
              min: 0,
              max: 100,
              initial: q,
            },
          ]}
          submit="Search"
          run={async (v) => {
            setQ(v.q ?? "");
            setAfter("");
          }}
        />
        {list.isPending && <p role="status">Loading drafts…</p>}
        {list.error && <p role="alert">{list.error.message}</p>}
        {list.data && !list.error && (
          <>
            {!list.data.items.length && (
              <p>
                {q
                  ? "No titles match your search."
                  : archived
                    ? "No archived drafts."
                    : "You have no active drafts."}
              </p>
            )}
            <ul className="draft-list">
              {list.data.items.map((draft) => (
                <li key={draft.id}>
                  <div>
                    <h3>{draft.title}</h3>
                    <small>
                      {draft.durationMinutes} min · Revision {draft.revision} ·{" "}
                      {draft.passingPercent === null
                        ? "No pass mark"
                        : draft.passingPercent + "% to pass"}
                    </small>
                  </div>
                  {archived ? (
                    <p>{draft.instructions}</p>
                  ) : (
                    <div className="draft-tools">
                      {(["edit", "archive", "delete"] as const).map((mode) => (
                        <button
                          key={mode}
                          className={
                            mode === "edit"
                              ? undefined
                              : mode === "delete"
                                ? "draft-delete"
                                : "draft-secondary"
                          }
                          onClick={() => select({ draft, mode })}
                        >
                          {
                            {
                              edit: "Edit",
                              archive: "Archive",
                              delete: "Delete",
                            }[mode]
                          }
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <div className="draft-tools">
              {after && (
                <button onClick={() => setAfter("")}>First page</button>
              )}
              {list.data.next && (
                <button onClick={() => setAfter(list.data.next ?? "")}>
                  Next page
                </button>
              )}
            </div>
          </>
        )}
      </Card>
    </>
  );
}
type Input = z.infer<typeof draftEdit>;
function Editor({
  draft,
  save,
  cancel,
}: {
  draft: Draft;
  save: (input: Input) => Promise<void>;
  cancel: () => void;
}) {
  const values = draftEdit.parse({
    title: draft.title,
    instructions: draft.instructions,
    durationMinutes: draft.durationMinutes,
    passingPercent: draft.passingPercent,
    shuffleQuestions: draft.shuffleQuestions,
    shuffleOptions: draft.shuffleOptions,
    revision: draft.revision,
  });
  const {
    register,
    handleSubmit,
    setError,
    formState: { isDirty, isSubmitting, errors },
  } = useForm<Input>({
    resolver: zodResolver(draftEdit),
    defaultValues: values,
  });
  return (
    <Card>
      <h2>Draft settings</h2>
      <p role="status">
        {isDirty ? "Unsaved changes" : "Saved draft"} · Revision{" "}
        {draft.revision}
      </p>
      <form
        className="identity-form"
        onSubmit={handleSubmit(async (input) => {
          try {
            await save(input);
          } catch (e) {
            setError("root", {
              message: e instanceof Error ? e.message : "Save failed.",
            });
          }
        })}
      >
        <fieldset disabled={isSubmitting} className="contents">
          <label>
            Assessment title
            <input {...register("title")} required maxLength={160} />
          </label>
          <label>
            Instructions
            <textarea {...register("instructions")} rows={5} maxLength={3000} />
          </label>
          <div className="draft-settings">
            <label>
              Duration in minutes
              <input
                {...register("durationMinutes", { valueAsNumber: true })}
                type="number"
                min={1}
                max={1440}
                required
              />
            </label>
            <label>
              Pass mark (%) · optional
              <input
                {...register("passingPercent", {
                  setValueAs: (v: string | null) =>
                    v === "" || v === null ? null : Number(v),
                })}
                type="number"
                min={0}
                max={100}
              />
            </label>
            <label>
              <input type="checkbox" {...register("shuffleQuestions")} />
              Shuffle questions
            </label>
            <label>
              <input type="checkbox" {...register("shuffleOptions")} />
              Shuffle answer options
            </label>
          </div>
          {Object.keys(errors).length > 0 && (
            <p role="alert">
              {errors.root?.message ?? "Check the title, timing and pass mark."}
            </p>
          )}
          <div className="draft-tools">
            <button type="submit">
              {isSubmitting ? "Saving…" : "Save draft"}
            </button>
            <button
              type="button"
              className="draft-secondary"
              onClick={() => {
                if (!isDirty || window.confirm("Discard unsaved changes?"))
                  cancel();
              }}
            >
              Back to drafts
            </button>
          </div>
        </fieldset>
      </form>
    </Card>
  );
}
