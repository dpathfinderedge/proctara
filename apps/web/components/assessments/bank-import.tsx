import { useState } from "react";
import { importReport } from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { control, toolsRow } from "@/components/ui/styles";
export function BankImport({
  organizationId,
  close,
  finish,
}: {
  organizationId: string;
  close: () => void;
  finish: (notice: string) => Promise<void>;
}) {
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<z.infer<typeof importReport>>();
  const [error, report] = useState("");
  const [busy, setBusy] = useState(false);
  async function send(confirm: boolean) {
    setBusy(true);
    report("");
    try {
      const reply = importReport.parse(
        await apiRequest(
          "question-bank/imports",
          "POST",
          { csv, confirm },
          organizationId,
        ),
      );
      setResult(reply);
      if (reply.created)
        await finish("Imported " + reply.created + " questions.");
    } catch (e) {
      report(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="grid gap-4">
      <h2>Import questions</h2>
      <a
        className="font-medium text-primary underline"
        href="/question-bank.csv"
        download
      >
        Download CSV template
      </a>
      <p>
        Replace the examples with up to 100 rows. Use true or false for
        switches. Separate options, answers and file types with |. For choice
        questions, enter the correct option numbers starting at 1. Keep each
        question on one line.
      </p>
      <label>
        CSV file
        <input
          className={control}
          type="file"
          accept=".csv"
          disabled={busy}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            setResult(undefined);
            setCsv("");
            report("");
            if (!file) return;
            if (file.size > 200000) {
              report("Choose a CSV up to 200 KB.");
              return;
            }
            setBusy(true);
            try {
              setCsv(await file.text());
            } catch {
              report("Cannot read this file.");
            } finally {
              setBusy(false);
            }
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <h3>
            {result.preview.length} valid · {result.errors.length} errors
          </h3>
          {result.errors.length > 0 && (
            <ul role="alert">
              {result.errors.map((e) => (
                <li key={e.row}>
                  Row {e.row} · {e.message}
                </li>
              ))}
            </ul>
          )}
          <ol className="max-h-64 list-decimal overflow-auto pl-6">
            {result.preview.map((q, i) => (
              <li className="wrap-anywhere" key={i}>
                {q.prompt} · {q.type}
              </li>
            ))}
          </ol>
        </>
      )}
      <div className={toolsRow}>
        <Button disabled={busy} onClick={close}>
          Cancel
        </Button>
        {result && !result.errors.length ? (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void send(true)}
          >
            Confirm import
          </Button>
        ) : (
          <Button
            disabled={busy || !csv}
            variant="primary"
            onClick={() => void send(false)}
          >
            Validate CSV
          </Button>
        )}
      </div>
    </Card>
  );
}
