"use client";
import { Button } from "@/components/ui/button";
import { control, check, formLayout, toolsRow } from "@/components/ui/styles";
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

import { Versions } from "./versions";
import { Copy } from "lucide-react";
import { duplicateDraftInput, versionSummary } from "@proctara/contracts";
import { QuestionEditor } from "./question-editor";
type Draft = z.infer<typeof draftRow>;
type Selection = {
  draft: Draft;
  mode:
    | "duplicate"
    | "history"
    | "publish"
    | "questions"
    | "edit"
    | "archive"
    | "delete";
};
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
    if (mode === "duplicate")
      return (
        <Card className="w-full max-w-2xl">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-accent p-3 text-primary">
              <Copy size={20} />
            </span>
            <h2>Duplicate assessment</h2>
          </div>
          <div className="my-5 rounded-xl border border-border bg-background p-4">
            <h3 className="wrap-anywhere">{draft.title}</h3>
            <p>
              Saved revision {draft.revision} · {draft.durationMinutes} min
            </p>
          </div>
          <p>
            The new draft includes your settings, questions, answer keys and
            images. It starts with no publication history or assignments.
          </p>
          <ActionForm
            fields={[
              {
                name: "title",
                label: "New assessment title",
                min: 1,
                max: 160,
                initial: ("Copy of " + draft.title)
                  .slice(0, 160)
                  .replace(/[\uD800-\uDBFF]$/u, ""),
              },
            ]}
            submit="Create copy"
            onCancel={() => select(null)}
            run={async (v) => {
              if (!v.title?.trim())
                throw Error("Enter a title for the new assessment.");
              const copy = draftRow.parse(
                await apiRequest(
                  path + "/copies",
                  "POST",
                  duplicateDraftInput.parse({
                    title: v.title,
                    revision: draft.revision,
                  }),
                  organizationId,
                ),
              );
              setAfter("");
              setQ("");
              setNotice("");
              select({ draft: copy, mode: "edit" });
              await cache.invalidateQueries({ queryKey: key });
            }}
          />
        </Card>
      );
    if (mode === "history")
      return (
        <Versions
          draft={draft}
          organizationId={organizationId}
          userId={userId}
          close={() => select(null)}
        />
      );
    if (mode === "publish")
      return (
        <Card>
          <h2>Publish “{draft.title}”?</h2>
          <p>
            Revision {draft.revision} will become version{" "}
            {(draft.versions[0]?.number ?? 0) + 1}. Its questions, images,
            answers and settings will be locked. Learners only receive access
            through an assignment.
          </p>
          <ActionForm
            fields={[]}
            submit="Confirm publication"
            run={async () => {
              const published = versionSummary.parse(
                await apiRequest(
                  path + "/versions",
                  "POST",
                  { revision: draft.revision },
                  organizationId,
                ),
              );
              await finish("Published version " + published.number + ".");
            }}
          />
          <Button onClick={() => select(null)}>Cancel</Button>
        </Card>
      );
    if (mode === "questions")
      return (
        <QuestionEditor
          draftId={draft.id}
          title={draft.title}
          path={path + "/questions"}
          organizationId={organizationId}
          userId={userId}
          close={() => select(null)}
        />
      );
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
          variant={mode === "archive" ? "primary" : "danger"}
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
        <Button onClick={() => select(null)}>Cancel</Button>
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
            layout="inline"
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
        <div className={toolsRow}>
          <h2>{archived ? "Archived assessments" : "Active assessments"}</h2>
          <Button
            variant="secondary"
            onClick={() => {
              setArchived(!archived);
              setAfter("");
              setNotice("");
            }}
          >
            {archived ? "View drafts" : "View archive"}
          </Button>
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
          layout="inline"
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
            <ul className="divide-y divide-border [&>li]:flex [&>li]:flex-wrap [&>li]:items-center [&>li]:justify-between [&>li]:gap-3 [&>li]:border-t [&>li]:border-border [&>li]:py-4 [&_p]:whitespace-pre-wrap">
              {list.data.items.map((draft) => (
                <li key={draft.id}>
                  <div>
                    <h3>{draft.title}</h3>
                    {draft.versions[0] && (
                      <p className="mt-1 text-xs font-semibold text-primary">
                        Published v{draft.versions[0].number}
                        {!archived &&
                        draft.revision !== draft.versions[0].revision
                          ? " · Unpublished changes"
                          : ""}
                      </p>
                    )}
                    <small>
                      {draft.durationMinutes} min · Revision {draft.revision} ·{" "}
                      {draft.passingPercent === null
                        ? "No pass mark"
                        : draft.passingPercent + "% to pass"}
                    </small>
                  </div>
                  {archived ? (
                    <>
                      <p>{draft.instructions}</p>
                      {draft.versions.length > 0 && (
                        <Button
                          onClick={() => select({ draft, mode: "history" })}
                        >
                          Version history
                        </Button>
                      )}
                    </>
                  ) : (
                    <div className={toolsRow}>
                      {(
                        [
                          "questions",
                          "edit",
                          "duplicate",
                          "publish",
                          "history",
                          "archive",
                          "delete",
                        ] as const
                      )
                        .filter((mode) =>
                          mode === "delete"
                            ? !draft.versions.length
                            : mode === "history"
                              ? draft.versions.length > 0
                              : mode === "publish"
                                ? draft.versions[0]?.revision !== draft.revision
                                : true,
                        )
                        .map((mode) => (
                          <Button
                            key={mode}
                            variant={
                              mode === "questions"
                                ? "primary"
                                : mode === "delete"
                                  ? "danger"
                                  : "secondary"
                            }
                            onClick={() => select({ draft, mode })}
                          >
                            {
                              {
                                questions: "Questions",
                                duplicate: "Duplicate",
                                publish: "Publish",
                                history: "Version history",
                                edit: "Edit",
                                archive: "Archive",
                                delete: "Delete",
                              }[mode]
                            }
                          </Button>
                        ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <div className={toolsRow}>
              {after && (
                <Button onClick={() => setAfter("")}>First page</Button>
              )}
              {list.data.next && (
                <Button onClick={() => setAfter(list.data.next ?? "")}>
                  Next page
                </Button>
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
        className={formLayout}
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
            <input
              className={control}
              {...register("title")}
              required
              maxLength={160}
            />
          </label>
          <label>
            Instructions
            <textarea
              className={control}
              {...register("instructions")}
              rows={5}
              maxLength={3000}
            />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label>
              Duration in minutes
              <input
                className={control}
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
                className={control}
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
              <input
                className={check}
                type="checkbox"
                {...register("shuffleQuestions")}
              />
              Shuffle questions
            </label>
            <label>
              <input
                className={check}
                type="checkbox"
                {...register("shuffleOptions")}
              />
              Shuffle answer options
            </label>
          </div>
          {Object.keys(errors).length > 0 && (
            <p role="alert">
              {errors.root?.message ?? "Check the title, timing and pass mark."}
            </p>
          )}
          <div className={toolsRow}>
            <Button variant="primary" type="submit">
              {isSubmitting ? "Saving…" : "Save draft"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                if (!isDirty || window.confirm("Discard unsaved changes?"))
                  cancel();
              }}
            >
              Back to drafts
            </Button>
          </div>
        </fieldset>
      </form>
    </Card>
  );
}
