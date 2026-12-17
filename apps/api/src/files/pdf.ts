import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

const run = promisify(execFile);
const report = z.object({
  version: z.literal(2),
  encrypt: z.object({ encrypted: z.literal(false) }),
  pages: z.array(z.unknown()).min(1),
  qpdf: z.array(z.unknown()).min(2),
});
// Inspect parsed PDF names, including dictionaries in object streams. Do not
// execute actions, load external resources or accept interactive documents.
const unsafe = new Set([
  "/OpenAction",
  "/AA",
  "/JavaScript",
  "/JS",
  "/Launch",
  "/EmbeddedFiles",
  "/EmbeddedFile",
  "/Filespec",
  "/EF",
  "/RichMedia",
  "/RichMediaContent",
  "/AcroForm",
  "/XFA",
  "/SubmitForm",
  "/ImportData",
  "/GoToR",
  "/GoToE",
  "/URI",
  "/Movie",
  "/Sound",
  "/Rendition",
  "/3D",
  "/Action",
  "/FileAttachment",
  "/Encrypt",
  "/FDF",
  "/Screen",
  "/PostScript",
]);
function checkObjects(value: unknown) {
  if (typeof value === "string" && unsafe.has(value))
    throw Error("Interactive PDF");
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (unsafe.has(key) || (key === "/A" && typeof item === "object"))
        throw Error("Interactive PDF");
      checkObjects(item);
    }
  }
}
export async function validatePdf(bytes: Buffer, executable = "qpdf") {
  if (
    !bytes.subarray(0, 5).equals(Buffer.from("%PDF-")) ||
    !bytes.subarray(-1024).toString("latin1").trimEnd().endsWith("%%EOF")
  )
    throw Error("Invalid document");
  const dir = await mkdtemp(join(tmpdir(), "proctara-"));
  try {
    const input = join(dir, "document.pdf");
    await writeFile(input, bytes, { mode: 0o600 });
    const opts = {
      timeout: 10000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    };
    await run(executable, ["--check", input], opts);
    const { stdout } = await run(
      executable,
      [
        "--json=2",
        "--json-key=qpdf",
        "--json-key=pages",
        "--json-key=encrypt",
        input,
      ],
      opts,
    );
    checkObjects(report.parse(JSON.parse(stdout)).qpdf);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
