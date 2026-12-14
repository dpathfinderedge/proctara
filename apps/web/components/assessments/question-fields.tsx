import { Bold, Italic, Code, Plus, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { control, check, toolsRow } from "@/components/ui/styles";
import { option, type Question, type Sheet } from "./question-sheet";

type Props = {
  q: Question;
  limits: Sheet["limits"];
  change: (q: Question) => void;
};
const mb = 1024 * 1024;
function toggle(values: string[], value: string) {
  return values.includes(value)
    ? values.filter((v) => v !== value)
    : [...values, value];
}

export function Prompt({ q, change }: Pick<Props, "q" | "change">) {
  const ref = useRef<HTMLTextAreaElement>(null);
  function wrap(marker: string) {
    const el = ref.current;
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    if (q.prompt.length + 2 * marker.length > 8000) return;
    change({
      ...q,
      prompt:
        q.prompt.slice(0, start) +
        marker +
        q.prompt.slice(start, end) +
        marker +
        q.prompt.slice(end),
    });
    el.focus();
    requestAnimationFrame(() =>
      el.setSelectionRange(start + marker.length, end + marker.length),
    );
  }
  return (
    <div>
      <label htmlFor="prompt">Question prompt</label>
      <div className="mt-2 overflow-hidden rounded-xl border border-input focus-within:border-primary">
        <div className="flex gap-1 border-b border-border bg-background px-2 py-1">
          {(
            [
              ["Bold", "**", Bold],
              ["Italic", "_", Italic],
              ["Inline code", "`", Code],
            ] as const
          ).map(([label, marker, Icon]) => (
            <Button
              key={label}
              variant="ghost"
              className="min-h-8 px-2 text-muted-foreground"
              aria-label={label}
              title={label}
              onClick={() => wrap(marker)}
            >
              <Icon size={16} />
            </Button>
          ))}
        </div>
        <textarea
          ref={ref}
          id="prompt"
          className="block w-full resize-y bg-card p-3 text-base font-normal sm:text-sm"
          rows={4}
          maxLength={8000}
          placeholder="What would you like to ask?"
          value={q.prompt}
          onChange={(e) => change({ ...q, prompt: e.target.value })}
        />
      </div>
    </div>
  );
}

export function Answers({ q, limits, change }: Props) {
  switch (q.type) {
    case "written":
      return <p>Review and grade this response manually.</p>;
    case "boolean":
      return (
        <label>
          Correct answer
          <select
            className={control}
            value={String(q.correct)}
            onChange={(e) =>
              change({ ...q, correct: e.target.value === "true" })
            }
          >
            <option value="true">True</option>
            <option value="false">False</option>
          </select>
        </label>
      );
    case "choice":
      return (
        <fieldset className="grid min-w-0 gap-3">
          <legend className="mb-2">Answer options</legend>
          <label>
            <input
              type="checkbox"
              className={check}
              checked={q.multiple}
              onChange={(e) =>
                change({ ...q, multiple: e.target.checked, correctIds: [] })
              }
            />
            Allow multiple correct answers
          </label>
          <p>
            Mark{" "}
            {q.multiple
              ? "all correct options. Learners must match the full set."
              : "one correct option."}
          </p>
          {q.options.map((o, i) => (
            <div key={o.id} className="flex items-center gap-3">
              <input
                className={check}
                type={q.multiple ? "checkbox" : "radio"}
                name="correct"
                aria-label={"Correct option " + (i + 1)}
                checked={q.correctIds.includes(o.id)}
                onChange={() =>
                  change({
                    ...q,
                    correctIds: q.multiple
                      ? toggle(q.correctIds, o.id)
                      : [o.id],
                  })
                }
              />
              <input
                className={control}
                aria-label={"Option " + (i + 1)}
                placeholder={"Option " + (i + 1)}
                maxLength={1000}
                value={o.label}
                onChange={(e) =>
                  change({
                    ...q,
                    options: q.options.map((a) =>
                      a === o ? { ...o, label: e.target.value } : a,
                    ),
                  })
                }
              />
              <Button
                variant="ghost"
                className="px-2 text-muted-foreground"
                aria-label={"Remove option " + (i + 1)}
                disabled={q.options.length <= 2}
                onClick={() =>
                  change({
                    ...q,
                    options: q.options.filter((a) => a !== o),
                    correctIds: q.correctIds.filter((v) => v !== o.id),
                  })
                }
              >
                <X size={16} />
              </Button>
            </div>
          ))}
          <Button
            variant="ghost"
            className="justify-self-start"
            disabled={q.options.length >= 50}
            onClick={() => change({ ...q, options: [...q.options, option()] })}
          >
            <Plus size={16} />
            Add option
          </Button>
        </fieldset>
      );
    case "gap":
      return (
        <>
          <label>
            Accepted answers · one per line
            <textarea
              rows={3}
              className={control}
              value={q.alternatives.join("\n")}
              onChange={(e) =>
                change({ ...q, alternatives: e.target.value.split("\n") })
              }
            />
          </label>
          <label>
            <input
              type="checkbox"
              className={check}
              checked={q.ignoreCase}
              onChange={(e) => change({ ...q, ignoreCase: e.target.checked })}
            />
            Ignore case
          </label>
          <label>
            <input
              type="checkbox"
              className={check}
              checked={q.normalizeWhitespace}
              onChange={(e) =>
                change({ ...q, normalizeWhitespace: e.target.checked })
              }
            />
            Ignore extra spaces
          </label>
        </>
      );
    case "file":
      return (
        <>
          <fieldset>
            <legend className="mb-2">Permitted formats</legend>
            <div className={toolsRow}>
              {limits.allowedTypes.map((t) => (
                <label key={t}>
                  <input
                    className={check}
                    type="checkbox"
                    checked={q.allowedTypes.includes(t)}
                    onChange={() =>
                      change({ ...q, allowedTypes: toggle(q.allowedTypes, t) })
                    }
                  />
                  {t.split("/")[1]?.toUpperCase()}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              Maximum files
              <select
                className={control}
                value={q.maxFiles}
                onChange={(e) =>
                  change({ ...q, maxFiles: Number(e.target.value) })
                }
              >
                {Array.from({ length: limits.maxFiles }, (_, i) => (
                  <option key={i}>{i + 1}</option>
                ))}
              </select>
            </label>
            <label>
              Size per file (MiB)
              <input
                type="number"
                className={control}
                required
                min={1 / mb}
                max={limits.maxBytesPerFile / mb}
                step="any"
                value={q.maxBytesPerFile / mb || ""}
                onChange={(e) =>
                  change({
                    ...q,
                    maxBytesPerFile: Math.round(Number(e.target.value) * mb),
                  })
                }
              />
            </label>
          </div>
          <p>
            Development limits apply. Up to {limits.maxFiles} files of{" "}
            {limits.maxBytesPerFile / mb} MiB each.
          </p>
        </>
      );
  }
}

export function Preview({ q, media }: { q: Question; media: React.ReactNode }) {
  return (
    <div className="grid gap-4 py-4">
      <div className="text-base whitespace-pre-wrap wrap-anywhere">
        {q.prompt
          .split(/(\*\*[^*\n]+\*\*|_[^_\n]+_|`[^`\n]+`)/g)
          .map((s, i) =>
            i % 2 === 0 ? (
              s
            ) : s.startsWith("**") ? (
              <strong key={i}>{s.slice(2, -2)}</strong>
            ) : s.startsWith("_") ? (
              <em key={i}>{s.slice(1, -1)}</em>
            ) : (
              <code key={i}>{s.slice(1, -1)}</code>
            ),
          )}
      </div>
      {media}
      <p>
        {q.marks} {q.marks === 1 ? "mark" : "marks"} ·{" "}
        {q.required ? "Required" : "Optional"}
      </p>
      {q.type === "choice" || q.type === "boolean" ? (
        (q.type === "choice"
          ? q.options.map((o) => o.label)
          : ["True", "False"]
        ).map((label, i) => (
          <label
            key={i}
            className="flex items-center gap-3 rounded-xl border border-border p-4 wrap-anywhere"
          >
            <input
              className={check}
              type={q.type === "choice" && q.multiple ? "checkbox" : "radio"}
              name="preview"
            />
            {label}
          </label>
        ))
      ) : q.type === "file" ? (
        <p>
          Attach up to {q.maxFiles} files · {q.maxBytesPerFile / mb} MiB each ·{" "}
          {q.allowedTypes.join(", ")}
        </p>
      ) : (
        <textarea
          aria-label="Your response"
          className={control}
          rows={q.type === "gap" ? 1 : 5}
        />
      )}
    </div>
  );
}
