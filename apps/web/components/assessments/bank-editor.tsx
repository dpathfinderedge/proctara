import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { bankMetadata, bankRow } from "@proctara/contracts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { control, check, formLayout, toolsRow } from "@/components/ui/styles";
import { apiRequest } from "@/lib/identity";
import { Answers, Preview, Prompt } from "./question-fields";
import {
  createQuestion,
  problem,
  sheet,
  types,
  type Sheet,
  type Question,
} from "./question-sheet";

type Props = {
  userId: string;
  organizationId: string;
  id: string;
  preview: boolean;
  limits: Sheet["limits"];
  collections: string[];
  close: () => void;
  finish: (notice: string) => Promise<void>;
};
const entry = bankRow.extend({ question: sheet.shape.questions.element });
export function BankEditor(props: Props) {
  const { id, userId, organizationId } = props;
  const detail = useQuery({
    queryKey: ["bank-detail", organizationId, userId, id],
    enabled: !!id,
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      entry.parse(
        await apiRequest(
          "question-bank/" + id,
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  if (id && detail.isPending) return <p role="status">Loading question…</p>;
  if (detail.error)
    return (
      <Card>
        <p role="alert">{detail.error.message}</p>
        <Button onClick={props.close}>Back</Button>
      </Card>
    );
  return <Edit {...props} initial={detail.data} />;
}
function Edit({
  initial,
  limits,
  close,
  finish,
  organizationId,
  collections,
  preview,
  id,
}: Props & { initial: z.infer<typeof entry> | undefined }) {
  const [q, set] = useState<Question>(
    () => initial?.question ?? createQuestion("choice", limits),
  );
  const [show, toggle] = useState(preview);
  const [error, report] = useState("");
  const {
    register,
    handleSubmit,
    formState: { isDirty, isSubmitting },
  } = useForm<z.infer<typeof bankMetadata>>({
    resolver: zodResolver(bankMetadata),
    defaultValues: {
      collection: initial?.collection ?? "",
      topic: initial?.topic ?? "",
      difficulty: initial?.difficulty ?? "",
    },
  });
  const [changed, dirty] = useState(false);
  function change(item: Question) {
    dirty(true);
    set(item);
    report("");
  }
  const save = handleSubmit(async (metadata) => {
    const invalid = problem(q);
    if (invalid) {
      report(invalid);
      return;
    }
    try {
      bankRow.parse(
        await apiRequest(
          id ? "question-bank/" + id : "question-bank",
          id ? "PATCH" : "POST",
          {
            ...metadata,
            question: q,
            ...(initial ? { revision: initial.revision } : {}),
          },
          organizationId,
        ),
      );
      await finish(id ? "Question updated." : "Question saved.");
    } catch (e) {
      report(e instanceof Error ? e.message : "Save failed.");
    }
  });
  return (
    <Card>
      <div className={toolsRow}>
        <h2 className="mr-auto">
          {show ? "Question preview" : id ? "Edit question" : "New question"}
        </h2>
        {!preview && (
          <Button disabled={isSubmitting} onClick={() => toggle(!show)}>
            {show ? "Resume editing" : "Preview"}
          </Button>
        )}
        <Button
          disabled={isSubmitting}
          onClick={() => {
            if (
              !(changed || isDirty) ||
              window.confirm("Discard unsaved changes?")
            )
              close();
          }}
        >
          Back to bank
        </Button>
      </div>
      {show ? (
        <Preview q={q} media={null} />
      ) : (
        <form className={formLayout} onSubmit={save}>
          <fieldset disabled={isSubmitting} className="contents">
            <div className="grid items-center gap-4 sm:grid-cols-[1fr_6rem_auto]">
              <label>
                Question type
                <select
                  className={control}
                  value={q.type}
                  onChange={(e) => {
                    if (
                      (initial || changed) &&
                      !window.confirm(
                        "Changing type clears the answer settings. Continue?",
                      )
                    )
                      return;
                    change({
                      ...createQuestion(e.target.value, limits),
                      prompt: q.prompt,
                      marks: q.marks,
                      required: q.required,
                    });
                  }}
                >
                  {Object.entries(types).map(([key, label]) => (
                    <option key={key} value={key}>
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
                  min={0}
                  required
                  value={q.marks || ""}
                  onChange={(e) =>
                    change({ ...q, marks: Number(e.target.value) })
                  }
                />
              </label>
              <label className="sm:mt-6">
                <input
                  type="checkbox"
                  checked={q.required}
                  className={check}
                  onChange={(e) => change({ ...q, required: e.target.checked })}
                />
                Required
              </label>
            </div>
            <Prompt q={q} change={change} />
            <Answers q={q} change={change} limits={limits} />
            <div className="grid gap-4 border-t border-border pt-5 sm:grid-cols-3">
              <label>
                Collection
                <input
                  className={control}
                  list="bank-names"
                  maxLength={100}
                  placeholder="Choose or create"
                  {...register("collection")}
                />
              </label>
              <datalist id="bank-names">
                {collections.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
              <label>
                Topic
                <input
                  className={control}
                  maxLength={100}
                  placeholder="Optional"
                  {...register("topic")}
                />
              </label>
              <label>
                Difficulty
                <select className={control} {...register("difficulty")}>
                  <option value="">Unspecified</option>
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </label>
            </div>
            {error && <p role="alert">{error}</p>}
            <Button
              variant="primary"
              type="submit"
              className="justify-self-end"
            >
              {isSubmitting ? "Saving…" : "Save question"}
            </Button>
          </fieldset>
        </form>
      )}
    </Card>
  );
}
