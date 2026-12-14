"use client";
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm, useWatch } from "react-hook-form";
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Copy,
  Trash2,
  Eye,
  Plus,
  ListOrdered,
} from "lucide-react";
import { draftRow } from "@proctara/contracts";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { check, control, formLayout, toolsRow } from "@/components/ui/styles";
import {
  sheet,
  types,
  createQuestion,
  problem,
  type Sheet,
  type Question,
} from "./question-sheet";
import { Answers, Preview, Prompt } from "./question-fields";

import { QuestionBank } from "./question-bank";
import { QuestionImage } from "./question-image";
type Props = {
  draftId: string;
  organizationId: string;
  userId: string;
  path: string;
  title: string;
  close: () => void;
};
export function QuestionEditor(props: Props) {
  const { organizationId, userId, path, close } = props;
  const query = useQuery({
    queryKey: ["authoring", organizationId, userId, path],
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    queryFn: async () =>
      sheet.parse(await apiRequest(path, "GET", undefined, organizationId)),
  });
  if (query.isPending) return <p role="status">Loading questions…</p>;
  if (query.error)
    return (
      <Card>
        <p role="alert">{query.error.message}</p>
        <Button onClick={close}>Back to drafts</Button>
      </Card>
    );
  return (
    <Editor
      key={organizationId + userId + path}
      {...props}
      initial={query.data}
    />
  );
}

function Editor({
  draftId,
  initial,
  title,
  path,
  organizationId,
  userId,
  close,
}: Props & { initial: Sheet }) {
  const cache = useQueryClient();
  const [index, select] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [picking, pick] = useState(false);
  const [preview, setPreview] = useState(false);
  const [revision, setRevision] = useState(initial.revision);
  const [message, report] = useState("");
  const {
    control: form,
    setValue,
    reset,
    handleSubmit,
    formState: { isSubmitting, isDirty },
  } = useForm({ defaultValues: { questions: initial.questions } });
  const questions = useWatch({ control: form, name: "questions" });
  const q = questions[index];
  const limits = initial.limits;
  useEffect(() => {
    if (!isDirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);
  function update(next: Question[], position = index) {
    setValue("questions", next, { shouldDirty: true });
    report("");
    select(Math.max(0, position));
  }
  function change(question: Question) {
    update(questions.map((item, i) => (i === index ? question : item)));
  }
  function move(to: number) {
    if (!q) return;
    const next = questions.slice();
    next.splice(index, 1);
    next.splice(to, 0, q);
    update(next, to);
  }
  const save = handleSubmit(async (data) => {
    const invalid = data.questions.findIndex(
      (item) =>
        problem(item) ||
        (item.type === "file" &&
          (!item.maxBytesPerFile ||
            item.maxBytesPerFile > limits.maxBytesPerFile)),
    );
    const item = data.questions[invalid];
    if (item) {
      select(invalid);
      setPreview(false);
      report(
        "Question " +
          (invalid + 1) +
          " · " +
          (problem(item) ?? "Check the file size."),
      );
      return;
    }
    const payload = { revision, questions: data.questions };
    if (new Blob([JSON.stringify(payload)]).size > 512 * 1024) {
      report("Reduce the draft size to 512 KiB or less.");
      return;
    }
    try {
      const row = draftRow.parse(
        await apiRequest(path, "PATCH", payload, organizationId),
      );
      // Keep the editor busy until list actions can use the acknowledged revision.
      await cache.invalidateQueries({
        queryKey: ["assessments", organizationId, userId],
      });
      setRevision(row.revision);
      reset(data);
    } catch (error) {
      report(
        error instanceof Error ? error.message : "Could not save questions.",
      );
    }
  });
  const total = Number(
    questions.reduce((sum, item) => sum + item.marks, 0).toPrecision(12),
  );
  if (picking)
    return (
      <QuestionBank
        organizationId={organizationId}
        userId={userId}
        cancel={() => pick(false)}
        insert={(items) => {
          update([...questions, ...items], questions.length);
          pick(false);
        }}
      />
    );
  const media = q && (
    <QuestionImage
      key={index}
      q={q}
      change={change}
      preview={preview}
      draftId={draftId}
      organizationId={organizationId}
      userId={userId}
      uploading={uploading}
      setUploading={setUploading}
    />
  );
  return (
    <form onSubmit={save}>
      <fieldset
        className="grid min-w-0 gap-5"
        disabled={isSubmitting || uploading}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Button
              variant="ghost"
              className="px-0"
              onClick={() => {
                if (!isDirty || window.confirm("Discard unsaved changes?"))
                  close();
              }}
            >
              <ArrowLeft size={16} />
              Back to drafts
            </Button>
            <h2 className="wrap-anywhere">{title}</h2>
            <p
              aria-live="polite"
              className="mt-1 text-sm text-muted-foreground"
            >
              Revision {revision} ·{" "}
              {isSubmitting ? "Saving…" : isDirty ? "Unsaved changes" : "Saved"}
            </p>
          </div>
          <div className={toolsRow}>
            {!preview && (
              <Button onClick={() => pick(true)}>From question bank</Button>
            )}
            <Button disabled={!q} onClick={() => setPreview(!preview)}>
              <Eye size={16} />
              {preview ? "Resume editing" : "Preview"}
            </Button>
            {(!preview || isDirty) && (
              <Button type="submit" variant="primary" disabled={!isDirty}>
                Save questions
              </Button>
            )}
          </div>
        </div>
        {message && <p role="alert">{message}</p>}
        <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <Card className="grid gap-4 p-4 sm:p-4">
            <div>
              <h3 className="flex items-center gap-2">
                <ListOrdered className="text-primary" size={18} />
                Outline
              </h3>
              <p className="mt-1 text-sm">
                {questions.length}{" "}
                {questions.length === 1 ? "question" : "questions"} · {total}{" "}
                {total === 1 ? "mark" : "marks"}
              </p>
            </div>
            {q && (
              <select
                aria-label="Jump to question"
                className={control + " lg:hidden"}
                value={index}
                onChange={(event) => select(Number(event.target.value))}
              >
                {questions.map((item, i) => (
                  <option key={i} value={i}>
                    {i + 1}. {item.prompt || types[item.type]}
                  </option>
                ))}
              </select>
            )}
            <div className="hidden max-h-[50vh] min-w-0 grid-cols-1 gap-1 overflow-auto p-1 lg:grid">
              {questions.map((item, i) => (
                <button
                  type="button"
                  key={i}
                  aria-current={i === index ? "step" : undefined}
                  onClick={() => select(i)}
                  title={item.prompt}
                  className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-accent aria-[current=step]:bg-accent aria-[current=step]:font-semibold aria-[current=step]:text-primary lg:w-full"
                >
                  <span className="grid size-6 shrink-0 place-items-center rounded-md border border-border bg-card text-xs">
                    {i + 1}
                  </span>
                  <span className="truncate">
                    {item.prompt || types[item.type]}
                  </span>
                </button>
              ))}
            </div>
            {!preview && (
              <Button
                onClick={() =>
                  update(
                    [...questions, createQuestion("choice", limits)],
                    questions.length,
                  )
                }
              >
                <Plus size={16} />
                Add question
              </Button>
            )}
          </Card>
          <Card>
            {!q ? (
              <div className="grid justify-items-center gap-3 py-10 text-center">
                <ListOrdered size={32} className="text-primary" />
                <h2>Build your first question</h2>
                <p>Choose a format to start.</p>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  {Object.entries(types).map(([type, label]) => (
                    <Button
                      key={type}
                      onClick={() => update([createQuestion(type, limits)])}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
                  <h3>
                    {preview ? "Preview · " : ""}Question {index + 1}
                  </h3>
                  {!preview && (
                    <div className={toolsRow}>
                      <Button
                        variant="ghost"
                        className="px-2"
                        aria-label="Move up"
                        title="Move up"
                        disabled={!index}
                        onClick={() => move(index - 1)}
                      >
                        <ArrowUp size={17} />
                      </Button>
                      <Button
                        variant="ghost"
                        className="px-2"
                        aria-label="Move down"
                        title="Move down"
                        disabled={index === questions.length - 1}
                        onClick={() => move(index + 1)}
                      >
                        <ArrowDown size={17} />
                      </Button>
                      <Button
                        variant="ghost"
                        className="px-2"
                        aria-label="Duplicate question"
                        title="Duplicate question"
                        onClick={() =>
                          update(
                            [
                              ...questions.slice(0, index + 1),
                              structuredClone(q),
                              ...questions.slice(index + 1),
                            ],
                            index + 1,
                          )
                        }
                      >
                        <Copy size={17} />
                      </Button>
                      <Button
                        variant="danger"
                        className="px-2"
                        aria-label="Remove question"
                        title="Remove question"
                        onClick={() => {
                          if (window.confirm("Remove this question?"))
                            update(
                              questions.filter((_, i) => i !== index),
                              Math.min(index, questions.length - 2),
                            );
                        }}
                      >
                        <Trash2 size={17} />
                      </Button>
                    </div>
                  )}
                </div>
                {preview ? (
                  <>
                    <Preview key={index} q={q} media={media} />
                  </>
                ) : (
                  <div className={formLayout}>
                    <div className="grid items-center gap-4 sm:grid-cols-[1fr_6rem_auto]">
                      <label>
                        Question type
                        <select
                          className={control}
                          value={q.type}
                          onChange={(e) => {
                            if (
                              (q.type !== "choice" ||
                                q.multiple ||
                                q.options.length !== 2 ||
                                q.correctIds.length ||
                                q.options.some((o) => o.label)) &&
                              q.type !== "written" &&
                              !window.confirm(
                                "Changing type clears answer settings. Continue?",
                              )
                            )
                              return;
                            change({
                              ...createQuestion(e.target.value, limits),
                              prompt: q.prompt,
                              ...(q.image ? { image: q.image } : {}),
                              marks: q.marks,
                              required: q.required,
                            });
                          }}
                        >
                          {Object.entries(types).map(([type, label]) => (
                            <option key={type} value={type}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Marks
                        <input
                          className={control}
                          type="number"
                          step="any"
                          required
                          min={0}
                          value={q.marks || ""}
                          onChange={(e) =>
                            change({ ...q, marks: Number(e.target.value) })
                          }
                        />
                      </label>
                      <label className="sm:mt-6">
                        <input
                          className={check}
                          type="checkbox"
                          checked={q.required}
                          onChange={(e) =>
                            change({ ...q, required: e.target.checked })
                          }
                        />
                        Required
                      </label>
                    </div>
                    <Prompt q={q} change={change} />
                    {media}
                    <Answers q={q} change={change} limits={limits} />
                  </div>
                )}
              </>
            )}
          </Card>
        </div>
      </fieldset>
    </form>
  );
}
