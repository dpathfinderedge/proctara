import { useQuery } from "@tanstack/react-query";
import { Reminders } from "./reminders";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { CalendarDays, UsersRound, ArrowLeft } from "lucide-react";
import {
  assignmentDefaults,
  assignmentInput,
  assignmentReview,
  assignmentRow,
} from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  control,
  formLayout,
  toolsRow,
  pageStack,
  check,
} from "@/components/ui/styles";
import { Picker, type Scope } from "./picker";
import { Summary, Roster } from "./shared";
type Input = z.infer<typeof assignmentInput>;
type Preview = {
  input: Input;
  result: z.infer<typeof assignmentReview>;
  after: string | null;
};
type Props = Scope & {
  title: string;
  number: number;
  duration: number;
  versionId: string;
  back: () => void;
};
function instant(value: string) {
  const d = new Date(value);
  if (
    !Number.isFinite(d.getTime()) ||
    new Date(d.getTime() - d.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16) !== value
  )
    throw Error("Enter a valid local date and time.");
  return d.toISOString();
}
export function Schedule(props: Props) {
  const { data, error } = useQuery({
    queryKey: [
      "assignment-defaults",
      props.userId,
      props.organizationId,
      props.versionId,
    ],
    gcTime: 0,
    queryFn: async () =>
      assignmentDefaults.parse(
        await apiRequest(
          "assignments/defaults",
          "GET",
          undefined,
          props.organizationId,
        ),
      ),
  });
  if (error)
    return (
      <Card>
        <p role="alert">{error.message}</p>
        <Button onClick={props.back}>Version history</Button>
      </Card>
    );
  if (!data) return <p role="status">Loading assignment settings…</p>;
  return <ScheduleForm {...props} defaults={data} />;
}
function ScheduleForm(
  props: Props & { defaults: z.infer<typeof assignmentDefaults> },
) {
  const [kind, tab] = useState<"learners" | "cohorts">("learners");
  const [learners, setLearners] = useState<string[]>([]);
  const [cohorts, setCohorts] = useState<string[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [error, report] = useState("");
  const [busy, pending] = useState(false);
  const {
    register,
    control: form,
    handleSubmit,
  } = useForm({
    defaultValues: {
      startsAt: "",
      endsAt: "",
      attemptLimit: props.defaults.attemptLimit,
      release: props.defaults.release,
      reminderMinutes: 0,
      releaseAt: "",
      navigation: "free",
      instructions: "",
      monitor: false,
      webcam: false,
      focus: true,
      fullscreen: false,
      clipboard: false,
      everyone: false,
    },
  });
  const webcamCheck = useWatch({ control: form, name: "webcam" });
  const monitored = useWatch({ control: form, name: "monitor" });
  const [everyone, release] = useWatch({
    control: form,
    name: ["everyone", "release"],
  });
  async function run(fn: () => Promise<void>) {
    report("");
    pending(true);
    try {
      await fn();
    } catch (e) {
      report(e instanceof Error ? e.message : "Unable to schedule.");
    } finally {
      pending(false);
    }
  }
  async function review(input: Input, after: string | null) {
    const result = assignmentReview.parse(
      await apiRequest(
        "assignments/review",
        "POST",
        { input, ...(after ? { after } : {}) },
        props.organizationId,
      ),
    );
    if (preview && preview.result.hash !== result.hash) {
      setPreview(undefined);
      throw Error("The roster changed. Review the selection again.");
    }
    setPreview({ input, result, after });
  }
  const submit = handleSubmit(
    ({ monitor, webcam, focus, fullscreen, clipboard, ...values }) =>
      run(async () => {
        const parsed = assignmentInput.safeParse({
          ...values,
          startsAt: instant(values.startsAt),
          endsAt: instant(values.endsAt),
          releaseAt:
            values.release === "scheduled" ? instant(values.releaseAt) : null,
          id: crypto.randomUUID(),
          versionId: props.versionId,
          security: monitor ? (webcam ? "webcam" : "browser") : "standard",
          browserControls: monitor
            ? [
                ...(focus ? ["focus"] : []),
                ...(fullscreen ? ["fullscreen"] : []),
                ...(clipboard ? ["clipboard"] : []),
              ]
            : [],
          learners: values.everyone ? [] : learners,
          cohorts: values.everyone ? [] : cohorts,
        });
        if (!parsed.success)
          throw Error(
            parsed.error.issues[0]?.message ?? "Check your settings.",
          );
        await review(parsed.data, null);
      }),
  );
  const message = error && (
    <p role="alert" className="text-sm text-destructive">
      {error}
    </p>
  );
  if (preview) {
    const { input, result, after } = preview;
    return (
      <Card className={pageStack}>
        <h2>Review assignment</h2>
        <Summary row={{ ...input, ...result }} />
        <Roster
          {...result}
          after={after}
          busy={busy}
          page={(cursor) => run(() => review(input, cursor))}
        />
        <p className="text-sm">
          The roster will be saved as shown. Later cohort changes won’t update
          it. Learners receive an in-app notice and email. Optional reminders
          follow their preferences.
        </p>
        {message}
        <div className={toolsRow}>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() =>
              run(async () => {
                assignmentRow.parse(
                  await apiRequest(
                    "assignments",
                    "POST",
                    { input, hash: result.hash },
                    props.organizationId,
                  ),
                );
                location.assign("/workspace/assignments");
              })
            }
          >
            Confirm assignment
          </Button>
          <Button
            disabled={busy}
            variant="secondary"
            onClick={() => {
              report("");
              setPreview(undefined);
            }}
          >
            Edit selection
          </Button>
        </div>
      </Card>
    );
  }
  return (
    <div className={pageStack}>
      <Button
        variant="ghost"
        className="justify-self-start px-0"
        onClick={props.back}
      >
        <ArrowLeft size={16} />
        Version history
      </Button>
      <div>
        <h2 className="wrap-anywhere">{props.title}</h2>
        <p>
          Version {props.number} · {props.duration} min ·{" "}
          {monitored
            ? webcamCheck
              ? "Webcam readiness"
              : "Browser proctoring"
            : "Standard security"}
        </p>
      </div>
      <form onSubmit={submit}>
        <fieldset
          disabled={busy}
          className="grid min-w-0 items-start gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
        >
          <Card>
            <h3 className={toolsRow}>
              <CalendarDays size={18} className="text-primary" />
              Availability & rules
            </h3>
            <p className="mt-2 text-xs text-muted-foreground">
              Times in {Intl.DateTimeFormat().resolvedOptions().timeZone}
            </p>
            <div className={formLayout + " sm:grid-cols-2"}>
              <label>
                Starts
                <input
                  className={control}
                  type="datetime-local"
                  required
                  {...register("startsAt")}
                />
              </label>
              <label>
                Deadline
                <input
                  className={control}
                  type="datetime-local"
                  required
                  {...register("endsAt")}
                />
              </label>
              <label>
                Attempt limit
                <input
                  className={control}
                  type="number"
                  min={1}
                  required
                  {...register("attemptLimit", { valueAsNumber: true })}
                />
              </label>
              <label>
                Navigation
                <select className={control} {...register("navigation")}>
                  <option value="free">Free navigation</option>
                  <option value="forward">Forward only</option>
                </select>
              </label>
              <Reminders
                field={register("reminderMinutes", { valueAsNumber: true })}
              />
              <label className="col-span-full">
                Result release
                <select className={control} {...register("release")}>
                  <option value="manual">Manual</option>
                  <option value="immediate">Immediate</option>
                  <option value="scheduled">Scheduled</option>
                </select>
              </label>
              {release === "scheduled" && (
                <label className="col-span-full">
                  Release time
                  <input
                    type="datetime-local"
                    required
                    className={control}
                    {...register("releaseAt")}
                  />
                </label>
              )}
              <label className="col-span-full">
                Assignment instructions
                <textarea
                  className={control}
                  rows={3}
                  maxLength={3000}
                  {...register("instructions")}
                />
              </label>
              <fieldset className="col-span-full grid gap-3 border-t border-border pt-5 text-sm">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    disabled={!props.defaults.canUseBrowser}
                    {...register("monitor")}
                  />
                  Browser proctoring
                </label>
                <p className="text-muted-foreground">
                  {props.defaults.canUseBrowser
                    ? "Learners confirm the rules before entry. Connection gaps and rapid resumes are logged for review. Rules are fixed once scheduled."
                    : "Your plan includes standard security. Browser proctoring requires a plan with monitoring."}
                </p>
                {monitored && (
                  <div className="grid gap-3 rounded-xl bg-muted/50 p-4">
                    {props.defaults.canCheckWebcam && (
                      <>
                        <label>
                          <input type="checkbox" {...register("webcam")} />{" "}
                          Webcam readiness test
                        </label>
                        {webcamCheck && (
                          <p className="text-muted-foreground">
                            Development only. Camera checks stay on the
                            learner’s device. Webcam exams are unavailable. Only
                            learners with an approved browser-only alternative
                            can start.
                          </p>
                        )}
                      </>
                    )}
                    <label>
                      <input type="checkbox" {...register("focus")} /> Report
                      tab changes and loss of focus
                    </label>
                    <label>
                      <input type="checkbox" {...register("fullscreen")} />{" "}
                      Require fullscreen and report exits
                    </label>
                    <label>
                      <input type="checkbox" {...register("clipboard")} /> Block
                      copy, cut and paste in the exam
                    </label>
                  </div>
                )}
              </fieldset>
            </div>
          </Card>
          <Card>
            <h3 className={toolsRow}>
              <UsersRound size={18} className="text-primary" />
              Recipients
            </h3>
            <div className={formLayout}>
              <label>
                <input
                  type="checkbox"
                  className={check}
                  {...register("everyone")}
                />
                All eligible learners
              </label>
              {!everyone && (
                <>
                  <div className={toolsRow}>
                    {(["learners", "cohorts"] as const).map((k) => (
                      <Button
                        key={k}
                        variant={kind === k ? "secondary" : "ghost"}
                        disabled={
                          k === "cohorts" && !props.defaults.canUseCohorts
                        }
                        aria-pressed={kind === k}
                        onClick={() => tab(k)}
                      >
                        {k === "learners"
                          ? "Learners (" + learners.length + ")"
                          : "Cohorts (" + cohorts.length + ")"}
                      </Button>
                    ))}
                  </div>
                  {!props.defaults.canUseCohorts && (
                    <p className="text-xs text-muted-foreground">
                      Cohort selection requires a plan with cohort management.
                    </p>
                  )}
                  <Picker
                    key={kind}
                    {...props}
                    kind={kind}
                    ids={kind === "learners" ? learners : cohorts}
                    change={kind === "learners" ? setLearners : setCohorts}
                  />
                </>
              )}
              <p className="text-xs text-muted-foreground">
                Each eligible learner appears once, even if selected in multiple
                groups.
              </p>
              {message}
              <Button variant="primary" type="submit">
                {busy ? "Checking recipients…" : "Review assignment"}
              </Button>
            </div>
          </Card>
        </fieldset>
      </form>
    </div>
  );
}
