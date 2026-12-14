"use client";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Copy,
  Eye,
  FolderOpen,
  LibraryBig,
  Plus,
  Shuffle,
  Upload,
} from "lucide-react";
import { z } from "zod";
import { bankPage, bankRow, bankSelection } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { check, control, toolsRow } from "@/components/ui/styles";
import { sheet, types, type Question } from "./question-sheet";
import { BankEditor } from "./bank-editor";
import { BankImport } from "./bank-import";

type Props = {
  organizationId: string;
  userId: string;
  insert?: (items: Question[]) => void;
  cancel?: () => void;
};
type Item = z.infer<typeof bankRow>;
type Filters = {
  q: string;
  topic: string;
  collection: string;
  difficulty: string;
  type: string;
};
const empty = { q: "", topic: "", collection: "", difficulty: "", type: "" };
const selection = z.strictObject({ questions: sheet.shape.questions });
export function QuestionBank({
  organizationId,
  userId,
  insert,
  cancel,
}: Props) {
  const [archived, setArchive] = useState(false);
  const [after, cursor] = useState("");
  const [filters, filter] = useState(empty);
  const [editing, edit] = useState<{ id: string; preview: boolean }>();
  const [importing, openImport] = useState(false);
  const [ids, select] = useState<string[]>([]);
  const [count, amount] = useState(1);
  const [error, report] = useState("");
  const [notice, notify] = useState("");
  const [busy, lock] = useState(false);
  const client = useQueryClient();
  const key = ["question-bank", organizationId, userId];
  const { register, reset, handleSubmit } = useForm<Filters>({
    defaultValues: empty,
  });
  const list = useQuery({
    queryKey: [...key, filters, after, archived],
    queryFn: async () => {
      const search = new URLSearchParams({ archived: String(archived) });
      for (const [k, v] of Object.entries({ ...filters, after }))
        if (v.trim()) search.set(k, v.trim());
      return bankPage.parse(
        await apiRequest(
          "question-bank?" + search,
          "GET",
          undefined,
          organizationId,
        ),
      );
    },
  });
  const page = list.data;
  function apply(next: Filters) {
    filter(next);
    reset(next);
    cursor("");
    report("");
    notify("");
  }
  async function finish(message: string) {
    apply(empty);
    setArchive(false);
    edit(undefined);
    openImport(false);
    notify(message);
    await client.invalidateQueries({ queryKey: key });
  }
  async function perform(run: () => Promise<void>) {
    lock(true);
    report("");
    notify("");
    try {
      await run();
    } catch (e) {
      report(e instanceof Error ? e.message : "Please try again.");
    } finally {
      lock(false);
    }
  }
  function modify(row: Item, action: "archive" | "duplicate") {
    if (
      action === "archive" &&
      !window.confirm(
        "Archive this question? Existing assessments will keep their copies.",
      )
    )
      return;
    void perform(async () => {
      bankRow.parse(
        await apiRequest(
          "question-bank/" + row.id + "/" + action,
          "POST",
          { revision: row.revision },
          organizationId,
        ),
      );
      await finish(
        action === "archive" ? "Question archived." : "Question duplicated.",
      );
    });
  }
  function add(random: boolean) {
    void perform(async () => {
      const input = bankSelection.parse(
        random ? { collection: filters.collection, count } : { ids },
      );
      const result = selection.parse(
        await apiRequest(
          "question-bank/selections",
          "POST",
          input,
          organizationId,
        ),
      );
      insert?.(result.questions);
    });
  }
  if (editing && page)
    return (
      <BankEditor
        {...editing}
        userId={userId}
        organizationId={organizationId}
        limits={page.limits}
        collections={page.collections}
        close={() => edit(undefined)}
        finish={finish}
      />
    );
  if (importing)
    return (
      <BankImport
        organizationId={organizationId}
        close={() => openImport(false)}
        finish={finish}
      />
    );
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2">
            <LibraryBig size={20} className="text-primary" />
            {insert
              ? "Choose questions"
              : archived
                ? "Archived questions"
                : "Private library"}
          </h2>
          <p className="mt-1">
            {insert
              ? "Add copies, then save your draft. Later bank edits won’t change them."
              : "Only you can access these questions in this workspace."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-sm:[&>button]:grow max-sm:[&>button]:px-2">
          {insert ? (
            <Button onClick={cancel} disabled={busy}>
              Back to editor
            </Button>
          ) : (
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  setArchive(!archived);
                  apply(empty);
                }}
              >
                <Archive size={16} />
                {archived ? "Active questions" : "View archive"}
              </Button>
              {!archived && (
                <>
                  <Button
                    disabled={!page?.imports || busy}
                    onClick={() => openImport(true)}
                  >
                    <Upload size={16} />
                    Import CSV
                  </Button>
                  <Button
                    variant="primary"
                    disabled={!page || busy}
                    onClick={() => edit({ id: "", preview: false })}
                  >
                    <Plus size={16} />
                    New question
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      </div>
      {!insert && !archived && page && !page.imports && (
        <p className="text-xs text-muted-foreground">
          Your current plan does not include CSV imports.
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
      <Card className="grid gap-4">
        <form
          className="grid min-w-0 grid-cols-2 items-end gap-3 xl:grid-cols-3 max-xl:[&>label:first-child]:col-span-full max-xl:[&>div]:col-span-full [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5 [&_label]:text-sm [&_label]:font-medium"
          onSubmit={handleSubmit(apply)}
        >
          <label>
            Search questions
            <input
              className={control}
              placeholder="Search by prompt"
              maxLength={100}
              {...register("q")}
            />
          </label>
          <label>
            Collection
            <input
              className={control}
              placeholder="All collections"
              list="collections"
              maxLength={100}
              {...register("collection")}
            />
          </label>
          <datalist id="collections">
            {page?.collections.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <label>
            Topic
            <input
              className={control}
              maxLength={100}
              placeholder="All topics"
              {...register("topic")}
            />
          </label>
          <label>
            Question type
            <select className={control} {...register("type")}>
              <option value="">All types</option>
              {Object.entries(types).map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Difficulty
            <select className={control} {...register("difficulty")}>
              <option value="">All levels</option>
              <option value="easy">Easy</option>
              <option value="medium">Medium</option>
              <option value="hard">Hard</option>
            </select>
          </label>
          <div className={toolsRow}>
            <Button type="submit" variant="primary">
              Apply filters
            </Button>
            <Button variant="ghost" onClick={() => apply(empty)}>
              Clear
            </Button>
          </div>
        </form>
        {page && page.collections.length > 0 && (
          <div className={toolsRow}>
            {page.collections.slice(0, 6).map((c) => (
              <Button
                className="min-h-9 px-3 text-xs"
                key={c}
                variant={filters.collection === c ? "primary" : "secondary"}
                onClick={() => apply({ ...empty, collection: c })}
              >
                <FolderOpen size={15} />
                <span className="truncate">{c}</span>
              </Button>
            ))}
          </div>
        )}
        {insert && (
          <div className="grid gap-3 rounded-xl bg-accent p-3">
            <div className={toolsRow}>
              <Button
                variant="primary"
                disabled={!ids.length || busy}
                onClick={() => add(false)}
              >
                Add selected ({ids.length})
              </Button>
              {ids.length > 0 && (
                <Button variant="ghost" onClick={() => select([])}>
                  Clear selection
                </Button>
              )}
            </div>
            {filters.collection.trim() ? (
              <div className={toolsRow}>
                <label className="flex items-center gap-2 text-sm">
                  Random count
                  <input
                    className={control + " max-w-20"}
                    type="number"
                    min={1}
                    max={50}
                    value={count || ""}
                    onChange={(e) => amount(Number(e.target.value))}
                  />
                </label>
                <Button
                  disabled={
                    busy || !Number.isInteger(count) || count < 1 || count > 50
                  }
                  onClick={() => add(true)}
                >
                  <Shuffle size={16} />
                  Draw from collection
                </Button>
                <p className="text-xs">
                  Samples the entire collection, independent of other filters.
                </p>
              </div>
            ) : (
              <p>Choose a collection to draw random questions.</p>
            )}
          </div>
        )}
        {list.isPending && <p role="status">Loading questions…</p>}
        {list.error && <p role="alert">{list.error.message}</p>}
        {page && !list.error && (
          <>
            {!page.items.length && (
              <p className="border-t border-border py-6 text-center">
                {Object.values(filters).some(Boolean)
                  ? "No matching questions. Try clearing the filters."
                  : archived
                    ? "No archived questions."
                    : "Your bank is empty. Create a question to reuse it in assessments."}
              </p>
            )}
            <ul className="divide-y divide-border">
              {page.items.map((row) => (
                <li
                  className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-4"
                  key={row.id}
                >
                  <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
                    {insert && (
                      <input
                        type="checkbox"
                        className={check}
                        aria-label={"Select " + row.prompt}
                        checked={ids.includes(row.id)}
                        disabled={
                          busy || (ids.length >= 50 && !ids.includes(row.id))
                        }
                        onChange={() =>
                          select(
                            ids.includes(row.id)
                              ? ids.filter((id) => id !== row.id)
                              : [...ids, row.id],
                          )
                        }
                      />
                    )}
                    <div className="min-w-0">
                      <h3 className="line-clamp-2 wrap-anywhere">
                        {row.prompt}
                      </h3>
                      <p className="mt-1 text-sm wrap-anywhere">
                        {[
                          types[row.type],
                          row.collection,
                          row.topic,
                          row.difficulty,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 max-sm:[&>button]:px-2">
                    <Button
                      disabled={busy}
                      onClick={() => edit({ id: row.id, preview: true })}
                    >
                      <Eye size={15} />
                      Preview
                    </Button>
                    {!insert && !archived && (
                      <>
                        <Button
                          disabled={busy}
                          onClick={() => edit({ id: row.id, preview: false })}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => modify(row, "duplicate")}
                        >
                          <Copy size={15} />
                          <span className="max-sm:sr-only">Duplicate</span>
                        </Button>
                        <Button
                          variant="ghost"
                          disabled={busy}
                          onClick={() => modify(row, "archive")}
                        >
                          <Archive size={15} />
                          <span className="max-sm:sr-only">Archive</span>
                        </Button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            <div className={toolsRow}>
              {after && <Button onClick={() => cursor("")}>First page</Button>}
              {page.next && (
                <Button onClick={() => cursor(page.next ?? "")}>
                  Next page
                </Button>
              )}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
