import { reviewAccess } from "@proctara/contracts";
import { useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { ArrowLeft, Download } from "lucide-react";
import {
  published,
  answerGrant,
  gradeReview,
  gradeEdit,
} from "@proctara/contracts";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { control, toolsRow } from "@/components/ui/styles";
import { apiRequest } from "@/lib/identity";
import type { Scope } from "./picker";
import { date } from "./shared";

type Review = z.infer<typeof gradeReview>;
type Props = Scope & {
  assignmentId: string;
  attemptId: string;
  close: () => void;
};
export function SubmissionReview({
  organizationId,
  userId,
  assignmentId,
  attemptId,
  close,
}: Props) {
  const client = useQueryClient();
  const [position, select] = useState(0);
  const path = "assignments/" + assignmentId + "/grading/" + attemptId;
  const base = ["assignments", organizationId, userId, assignmentId, "grading"];
  const key = ["submission", organizationId, userId, assignmentId, attemptId];
  const review = useQuery({
    queryKey: key,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () =>
      gradeReview.parse(
        await apiRequest(path, "GET", undefined, organizationId),
      ),
  });
  const save = useMutation({
    mutationFn: async (input: z.infer<typeof gradeEdit>) =>
      gradeReview.parse(await apiRequest(path, "PATCH", input, organizationId)),
    onSuccess: async (data) => {
      client.setQueryData(key, data);
      await client.invalidateQueries({ queryKey: base });
    },
  });
  const [confirm, ask] = useState(false);
  const publish = useMutation({
    mutationFn: async (revision: number) =>
      published.parse(
        await apiRequest(
          path + "/release",
          "POST",
          { revision },
          organizationId,
        ),
      ),
    onSuccess: async () => {
      ask(false);
      save.reset();
      await review.refetch();
    },
  });
  const permission = useMutation({
    mutationFn: async (enabled: boolean) =>
      reviewAccess.parse(
        await apiRequest(
          path + "/answer-review",
          "PATCH",
          { enabled },
          organizationId,
        ),
      ),
    onSuccess: async () => {
      await review.refetch();
    },
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      const grant = answerGrant.parse(
        await apiRequest(
          path + "/file-access",
          "POST",
          { id, position },
          organizationId,
        ),
      );
      const link = document.createElement("a");
      link.href = grant.url;
      link.rel = "noreferrer";
      link.click();
    },
  });
  const data = review.data;
  const item = data?.items[position];
  return (
    <div className="grid min-w-0 gap-4 text-sm">
      <Button
        className="justify-self-start"
        variant="ghost"
        disabled={save.isPending}
        onClick={close}
      >
        <ArrowLeft size={16} />
        Back to submissions
      </Button>
      {review.isPending ? (
        <p role="status">Loading answers…</p>
      ) : review.error ? (
        <p role="alert">
          {review.error.message}{" "}
          <Button onClick={() => review.refetch()}>Retry</Button>
        </p>
      ) : (
        data && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 p-4">
              <div>
                <h3 className="font-semibold wrap-anywhere">{data.learner}</h3>
                <p className="text-xs text-muted-foreground">
                  Attempt {data.number} ·{" "}
                  {data.released ? "Released" : "Unreleased"}
                </p>
              </div>
              <strong className="tabular-nums">
                {data.total === null
                  ? data.items.filter((i) => i.awarded === null).length +
                    " awaiting marks"
                  : data.total +
                    " / " +
                    data.maximum +
                    " · " +
                    data.percentage +
                    "%" +
                    (data.passed === null
                      ? ""
                      : data.passed
                        ? " · Passed"
                        : " · Failed")}
              </strong>
            </div>
            {data.best && (
              <p className="text-muted-foreground">
                Highest finalized score · {data.best.total} /{" "}
                {data.best.maximum} (attempt {data.best.number})
              </p>
            )}
            {data.released && (
              <div className="grid gap-2 rounded-xl border border-border p-4">
                <strong>Answer review</strong>
                <p>
                  Allow this learner to see the questions and their responses
                  once all assignments for this assessment have ended. Review
                  pauses during new deliveries.
                </p>
                <Button
                  className="justify-self-start"
                  disabled={permission.isPending}
                  onClick={() => permission.mutate(!data.answerReview)}
                >
                  {data.answerReview
                    ? "Disable answer review"
                    : "Enable answer review"}
                </Button>
                {permission.error && (
                  <p role="alert">{permission.error.message}</p>
                )}
              </div>
            )}
            {data.released ? (
              <p role="status">
                Changes to marks or feedback are visible to the learner and
                trigger a notification.
              </p>
            ) : (
              data.release === "manual" &&
              data.total !== null && (
                <div className={toolsRow}>
                  {confirm ? (
                    <>
                      <p>
                        Publish this attempt’s marks and feedback to the learner
                        now?
                      </p>
                      <Button
                        variant="primary"
                        disabled={publish.isPending}
                        onClick={() => publish.mutate(data.revision)}
                      >
                        Confirm publication
                      </Button>
                      <Button
                        disabled={publish.isPending}
                        onClick={() => ask(false)}
                      >
                        Cancel publication
                      </Button>
                    </>
                  ) : (
                    <Button disabled={save.isPending} onClick={() => ask(true)}>
                      Publish result
                    </Button>
                  )}
                  {publish.error && <p role="alert">{publish.error.message}</p>}
                </div>
              )
            )}
            <label className="grid gap-2 font-medium">
              Review section
              <select
                className={control}
                disabled={save.isPending}
                value={position}
                onChange={(e) => {
                  select(Number(e.target.value));
                  save.reset();
                  download.reset();
                }}
              >
                {data.items.map((q, i) => (
                  <option key={i} value={i}>
                    Question {i + 1} ·{" "}
                    {q.awarded === null
                      ? "Needs review"
                      : q.awarded + " / " + q.maximum}
                  </option>
                ))}
                <option value={-1}>Overall feedback</option>
              </select>
            </label>
            {item && (
              <div className="grid min-w-0 gap-3 wrap-anywhere">
                <p className="whitespace-pre-wrap font-semibold">
                  {item.prompt}
                </p>
                <div className="grid gap-2 border-l-2 border-primary pl-4">
                  <span className="text-xs font-medium text-muted-foreground">
                    Learner response
                  </span>
                  {item.response.map((text, i) => (
                    <p className="whitespace-pre-wrap" key={i}>
                      {text.trim() ? text : "No response"}
                    </p>
                  ))}
                  {!item.files.length && !item.response.length && (
                    <p>No response</p>
                  )}
                  {item.files.map((file) => (
                    <Button
                      className="justify-self-start"
                      key={file.id}
                      disabled={download.isPending}
                      onClick={() => download.mutate(file.id)}
                    >
                      <Download size={16} />
                      {file.name}
                    </Button>
                  ))}
                  {download.error && (
                    <p role="alert">{download.error.message}</p>
                  )}
                </div>
              </div>
            )}
            <MarkForm
              key={position + "-" + data.revision}
              data={data}
              position={position}
              pending={save.isPending || confirm}
              submit={save.mutate}
            />
            {save.isSuccess && (
              <p role="status">
                {data.released
                  ? "Published result updated."
                  : "Grade saved. Results remain private."}
              </p>
            )}
            {save.error && (
              <div role="alert">
                {save.error.message}{" "}
                <Button
                  onClick={() => {
                    save.reset();
                    void review.refetch();
                  }}
                >
                  Reload submission
                </Button>
              </div>
            )}
            {data.history.length > 0 && (
              <details>
                <summary className="cursor-pointer font-medium">
                  Recent grading history · Last {data.history.length}
                </summary>
                <ol className="mt-3 divide-y divide-border">
                  {data.history.map((entry) => (
                    <li className="py-3 wrap-anywhere" key={entry.revision}>
                      <p className="text-xs text-muted-foreground">
                        {entry.actor} · {date(entry.createdAt)}
                      </p>
                      {entry.changes.length === 0
                        ? "Overall feedback"
                        : entry.changes.map((change) => (
                            <p key={change.position}>
                              Question {change.position + 1} ·{" "}
                              {change.previous ?? "Unmarked"} → {change.awarded}
                            </p>
                          ))}
                      <p>{entry.reason}</p>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </>
        )
      )}
    </div>
  );
}
function MarkForm({
  data,
  position,
  pending,
  submit,
}: {
  data: Review;
  position: number;
  pending: boolean;
  submit: (input: z.infer<typeof gradeEdit>) => void;
}) {
  const item = data.items[position];
  const {
    register,
    handleSubmit,
    formState: { errors },
    setError,
  } = useForm<{ mark: string; feedback: string; reason: string }>({
    defaultValues: {
      mark: item?.awarded?.toString() ?? "",
      feedback: item?.feedback ?? data.feedback,
      reason: "",
    },
  });
  return (
    <form
      className="grid gap-3"
      onSubmit={handleSubmit((values) => {
        const parsed = gradeEdit.safeParse({
          revision: data.revision,
          question: item ? { position, awarded: Number(values.mark) } : null,
          feedback: values.feedback,
          reason: values.reason,
        });
        if (parsed.success) submit(parsed.data);
        else
          setError("root", {
            message: "Enter a valid mark, feedback and a reason.",
          });
      })}
    >
      {item && (
        <label className="grid gap-1 font-medium">
          Awarded marks out of {item.maximum}
          <input
            className={control + " max-w-44"}
            type="number"
            step="any"
            required
            min={0}
            max={item.maximum}
            {...register("mark")}
          />
        </label>
      )}
      <label className="grid gap-1 font-medium">
        {item ? "Question feedback" : "Overall feedback"}
        <textarea
          className={control + " py-2"}
          rows={3}
          maxLength={2000}
          {...register("feedback")}
        />
      </label>
      <label className="grid gap-1 font-medium">
        Reason for change (private)
        <input
          className={control}
          required
          maxLength={500}
          {...register("reason")}
        />
      </label>
      {errors.root && <p role="alert">{errors.root.message}</p>}
      <div className={toolsRow}>
        <Button variant="primary" type="submit" disabled={pending}>
          {pending ? "Saving…" : item ? "Save mark" : "Save overall feedback"}
        </Button>
        <span className="text-xs text-muted-foreground">
          Save before switching sections.
        </span>
      </div>
    </form>
  );
}
