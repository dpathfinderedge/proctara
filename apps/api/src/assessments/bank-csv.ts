import type { z } from "zod";
import type { bankInput } from "./bank.js";

const header =
  "type,prompt,marks,required,collection,topic,difficulty,options,answer,multiple,ignoreCase,normalizeWhitespace,allowedTypes,maxFiles,maxMiB";
type Entry = z.infer<typeof bankInput>;

function record(line: string) {
  const cells: string[] = [];
  let value = "",
    quoted = false,
    closed = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (line[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ",") {
      cells.push(value);
      value = "";
      closed = false;
    } else if (closed) return null;
    else if (c === '"') {
      if (value) return null;
      quoted = true;
    } else value += c;
  }
  return quoted ? null : [...cells, value];
}
function flag(value: string) {
  return value === "true" ? true : value === "false" ? false : undefined;
}
function split(value: string) {
  return value ? value.split("|") : [];
}
export function parseBankCsv(csv: string, schema: typeof bankInput) {
  const rows: Entry[] = [];
  const errors: { row: number; message: string }[] = [];
  const lines = csv
    .replace(/^\uFEFF/, "")
    .trimEnd()
    .split(/\r?\n/);
  const columns = record(lines.shift() ?? "");
  if (
    columns?.length !== 15 ||
    columns.join(",") !== header ||
    lines.length < 1 ||
    lines.length > 100
  )
    return {
      rows,
      errors: [
        { row: 1, message: "Use the template header and 1–100 question rows." },
      ],
    };
  lines.forEach((line, i) => {
    function reject(message: string) {
      errors.push({ row: i + 2, message });
    }
    const values = record(line);
    if (!values || values.length !== 15)
      return reject(
        "Expected 15 columns. Quote commas and use one line per question.",
      );
    const [
      type,
      prompt,
      marks,
      required,
      collection,
      topic,
      difficulty,
      options = "",
      answer = "",
      multiple = "",
      ignore = "",
      spaces = "",
      formats = "",
      count,
      size,
    ] = values;
    const common = {
      type,
      prompt,
      marks: Number(marks),
      required: flag(required ?? ""),
    };
    const key =
      type === "choice"
        ? {
            options: split(options).map((label, index) => ({
              label,
              id: String(index + 1),
            })),
            correctIds: split(answer),
            multiple: flag(multiple),
          }
        : type === "boolean"
          ? { correct: flag(answer) }
          : type === "gap"
            ? {
                alternatives: split(answer),
                ignoreCase: flag(ignore),
                normalizeWhitespace: flag(spaces),
              }
            : type === "file"
              ? {
                  allowedTypes: split(formats),
                  maxFiles: Number(count),
                  maxBytesPerFile: Number(size) * 1048576,
                }
              : {};
    if (
      (type !== "choice" && (options || multiple)) ||
      (type !== "gap" && (ignore || spaces)) ||
      (type !== "file" && (formats || count || size)) ||
      ((type === "file" || type === "written") && answer)
    )
      return reject("Clear fields that do not apply to this question type.");
    const parsed = schema.safeParse({
      collection,
      topic,
      difficulty,
      question: { ...common, ...key },
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reject(
        (issue?.path.join(".") || "question") +
          " — " +
          (issue?.message ?? "Check the question."),
      );
    }
    rows.push(parsed.data);
  });
  return { rows, errors };
}
