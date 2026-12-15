import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, History, LockKeyhole } from "lucide-react";
import {
  draftRow,
  draftSettings,
  versionPage,
  versionSummary,
} from "@proctara/contracts";
import { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { toolsRow } from "@/components/ui/styles";
import { Schedule } from "../assignments/schedule";
import { Preview } from "./question-fields";
import { sheet } from "./question-sheet";
import { ImageDisplay } from "./question-image";

const snapshot = versionSummary.extend({
  settings: draftSettings,
  questions: sheet.shape.questions.min(1),
});
type Props = {
  draft: z.infer<typeof draftRow>;
  organizationId: string;
  userId: string;
  close: () => void;
};

export function Versions({ draft, organizationId, userId, close }: Props) {
  const [before, setBefore] = useState<number | null>(null);
  const [id, select] = useState<string>();
  const [index, go] = useState(0);
  const path = "assessments/" + draft.id + "/versions";
  const key = ["assessment-versions", organizationId, userId, draft.id];
  const list = useQuery({
    queryKey: [...key, "list", before],
    queryFn: async () =>
      versionPage.parse(
        await apiRequest(
          path + (before ? "?before=" + before : ""),
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  const selected = id ?? list.data?.items[0]?.id;
  const detail = useQuery({
    queryKey: [...key, "snapshot", selected],
    enabled: !!selected,
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      snapshot.parse(
        await apiRequest(
          path + "/" + selected,
          "GET",
          undefined,
          organizationId,
        ),
      ),
  });
  const [scheduling, setScheduling] = useState(false);
  const item = detail.data;
  if (item && scheduling && !draft.archivedAt)
    return (
      <Schedule
        versionId={item.id}
        title={item.settings.title}
        duration={item.settings.durationMinutes}
        number={item.number}
        organizationId={organizationId}
        userId={userId}
        back={() => setScheduling(false)}
      />
    );
  const q = item?.questions[index];
  const error = list.error ?? detail.error;
  function page(cursor: number | null) {
    setBefore(cursor);
    select(undefined);
    go(0);
  }
  return (
    <div className="grid min-w-0 gap-4">
      <Button
        variant="ghost"
        className="justify-self-start px-0"
        onClick={close}
      >
        <ArrowLeft size={16} />
        Back to assessments
      </Button>
      <h2>Version history</h2>
      {error && <p role="alert">{error.message}</p>}
      {!error && (list.isPending || (selected && detail.isPending)) && (
        <p role="status">Loading version…</p>
      )}
      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <Card className="grid gap-2 p-3 sm:p-3">
          <h3 className="flex items-center gap-2 p-2">
            <History size={17} className="text-primary" />
            Publications
          </h3>
          {list.data?.items.map((v) => (
            <button
              className="grid gap-1 rounded-xl p-3 text-left text-sm hover:bg-accent aria-pressed:bg-accent aria-pressed:text-primary"
              type="button"
              key={v.id}
              aria-pressed={selected === v.id}
              onClick={() => {
                select(v.id);
                go(0);
              }}
            >
              <strong>Version {v.number}</strong>
              <span className="text-xs">
                Revision {v.revision} ·{" "}
                {new Date(v.publishedAt).toLocaleDateString()}
              </span>
            </button>
          ))}
          {list.data?.next && (
            <Button onClick={() => page(list.data.next)}>Older versions</Button>
          )}
          {before && (
            <Button onClick={() => page(null)}>Newest versions</Button>
          )}
        </Card>
        {!error && item && q && (
          <Card>
            <div className="flex items-center gap-2 text-xs font-semibold text-primary">
              <LockKeyhole size={15} />
              Version {item.number} · Read only
            </div>
            <h2 className="mt-2 wrap-anywhere">{item.settings.title}</h2>
            <p>
              {item.settings.durationMinutes} min · {item.totalMarks} total
              marks ·{" "}
              {item.settings.passingPercent === null
                ? "No pass mark"
                : item.settings.passingPercent + "% to pass"}
            </p>
            <p className="mt-2 text-sm">
              Shuffle questions {item.settings.shuffleQuestions ? "on" : "off"}{" "}
              · Shuffle options {item.settings.shuffleOptions ? "on" : "off"}
            </p>
            {!draft.archivedAt && (
              <Button className="my-3" onClick={() => setScheduling(true)}>
                Schedule this version
              </Button>
            )}
            {item.settings.instructions && (
              <p className="mt-4 whitespace-pre-wrap wrap-anywhere">
                {item.settings.instructions}
              </p>
            )}
            <div className="mt-5 border-t border-border pt-5">
              <h3>
                Question {index + 1} of {item.questionCount}
              </h3>
              <Preview
                key={item.id + index}
                q={q}
                media={
                  q.image && (
                    <ImageDisplay
                      image={q.image}
                      userId={userId}
                      organizationId={organizationId}
                      draftId={draft.id}
                    />
                  )
                }
              />
              <div className={toolsRow}>
                <Button disabled={!index} onClick={() => go(index - 1)}>
                  Previous
                </Button>
                <Button
                  disabled={index + 1 >= item.questionCount}
                  onClick={() => go(index + 1)}
                >
                  Next question
                </Button>
              </div>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
