import { useState } from "react";
import { Paperclip, Upload, ShieldCheck } from "lucide-react";
import type { z } from "zod";
import { examUpload, type examState } from "@proctara/contracts";
import { Button } from "@/components/ui/button";

type State = z.infer<typeof examState>;
export type FileAction =
  | { action: "reserve"; file: File }
  | { action: "discard" | "attach"; assetId: string };

export function Illustration({
  image,
  retry,
}: {
  image: NonNullable<State["question"]["image"]>;
  retry: () => void;
}) {
  // Keep a loaded illustration stable through heartbeat URL rotation.
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const source = loaded ?? image.url;
  return failed === source ? (
    <div role="alert">
      Illustration unavailable.{" "}
      <Button
        onClick={() => {
          setFailed(undefined);
          retry();
        }}
      >
        Retry image
      </Button>
    </div>
  ) : (
    <img
      src={source}
      onLoad={() => setLoaded(source)}
      alt={image.alt}
      referrerPolicy="no-referrer"
      className="mx-auto mb-5 max-h-96 max-w-full rounded-lg object-contain"
      onError={() => {
        setLoaded(undefined);
        setFailed(source);
      }}
    />
  );
}

export async function transfer(url: string, file: File, signal: AbortSignal) {
  const response = await fetch(url, {
    method: "PUT",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": file.type },
    body: file,
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
  });
  if (!response.ok)
    throw Error(
      "Upload failed. Discard this upload and select the file again.",
    );
}

export function FileAnswer({
  state,
  disabled,
  run,
  busy,
}: {
  state: State;
  disabled: boolean;
  run: (action: FileAction) => void;
  busy: string;
}) {
  const [error, report] = useState("");
  const limits = state.question.limits;
  if (!limits) return <p role="alert">File settings unavailable.</p>;
  const { allowedTypes, maxFiles, maxBytesPerFile } = limits;
  const pending = state.files.some((file) => !file.attached);
  const full = state.files.length >= maxFiles;
  return (
    <div className="grid min-w-0 gap-4">
      <p className="text-sm text-muted-foreground">
        {allowedTypes
          .map((type) => type.split("/")[1]?.toUpperCase())
          .join(", ")}{" "}
        · Up to{" "}
        {maxBytesPerFile % 1048576 === 0
          ? maxBytesPerFile / 1048576 + " MiB"
          : maxBytesPerFile.toLocaleString() + " bytes"}{" "}
        each · {maxFiles} {maxFiles === 1 ? "file" : "files"} maximum
      </p>
      {state.files.map((file) => (
        <div
          key={file.id}
          className="grid min-w-0 gap-2 rounded-xl border border-border p-4"
        >
          <strong className="flex items-start gap-2 text-sm">
            <Paperclip size={16} className="shrink-0" />
            <bdi className="wrap-anywhere">{file.fileName}</bdi>
          </strong>
          <p role="status" className="text-sm">
            {file.attached
              ? "Attached and saved"
              : file.state === "ready"
                ? "Scan passed. Attach this file to save it as your answer."
                : file.state === "rejected"
                  ? "Validation failed. Discard this file and retry."
                  : file.state === "scanning"
                    ? "Scanning privately. This file is not yet part of your answer."
                    : busy === "reserve"
                      ? "Uploading…"
                      : "Upload incomplete. Discard it and try again."}
          </p>
          <div className="flex flex-wrap gap-2">
            {file.state === "ready" && !file.attached && (
              <Button
                variant="primary"
                disabled={disabled}
                onClick={() => run({ action: "attach", assetId: file.id })}
              >
                <ShieldCheck size={16} />
                Attach file
              </Button>
            )}
            <Button
              disabled={disabled}
              onClick={() => run({ action: "discard", assetId: file.id })}
            >
              {file.attached ? "Remove file" : "Discard upload"}
            </Button>
          </div>
        </div>
      ))}
      {!full && !pending && (
        <label className="grid min-w-0 cursor-pointer gap-3 rounded-xl border border-dashed border-border bg-muted/40 p-4 text-sm font-medium">
          <span className="flex items-center gap-2">
            <Upload size={16} />
            Choose a file
          </span>
          <input
            type="file"
            className="w-full min-w-0 text-sm file:mr-2 file:rounded-lg file:bg-primary file:px-3 file:py-2 file:text-primary-foreground"
            accept={allowedTypes.join(",")}
            disabled={disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (
                !allowedTypes.some((t) => t === file.type) ||
                file.size > maxBytesPerFile ||
                !examUpload.safeParse({
                  fileName: file.name,
                  bytes: file.size,
                  contentType: file.type,
                }).success
              ) {
                report(
                  "Choose a permitted nonempty file within the size limit and use a short, plain file name.",
                );
                return;
              }
              report("");
              run({ action: "reserve", file });
            }}
          />
        </label>
      )}
      {busy === "reserve" && <p role="status">Uploading to private storage…</p>}
      {error && <p role="alert">{error}</p>}
      <p className="text-xs text-muted-foreground">
        Only attached files count. Complete the scan and attachment before time
        runs out.
      </p>
    </div>
  );
}
