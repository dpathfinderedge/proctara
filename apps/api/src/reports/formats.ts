import { createRequire } from "node:module";
import { buffer } from "node:stream/consumers";
import PDFDocument from "pdfkit";
import writeExcelFile, { type Row } from "write-excel-file/node";
import type { Report } from "./data.js";
import type { Input } from "./service.js";

const resolve = createRequire(import.meta.url).resolve;

// Neutralize spreadsheet operators even behind invisible characters, then quote every field.
function csvField(value: string | number) {
  const text = String(value);
  const prefix = /^[\s\p{Cc}\p{Cf}]*[=+@＝＋＠－\-\t\r\n]/u.test(text)
    ? "'"
    : "";
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}
function csv(report: Report) {
  const metadata = [report.title, ...report.context].map((s) => [
    s,
    ...Array<string>(report.columns.length - 1).fill(""),
  ]);
  const lines = [...metadata, report.columns, ...report.rows].map((row) =>
    row.map(csvField).join(","),
  );
  return Buffer.from("\ufeff" + lines.join("\r\n") + "\r\n");
}

function clean(text: string) {
  return text.replace(/[^\P{Cc}\t\n\r]/gu, " ");
}
async function xlsx(report: Report) {
  const headings = (values: string[]): Row =>
    values.map((value) => ({
      type: String,
      value,
      fontWeight: "bold",
      backgroundColor: "#4338CA",
      color: "#FFFFFF",
    }));
  // Keep data separate from the methodology so filters and numeric columns work from row one.
  const data: Row[] = report.rows.map((row) =>
    row.map((value) =>
      typeof value === "number"
        ? { type: Number, value }
        : { type: String, value: clean(value) },
    ),
  );
  return writeExcelFile([
    {
      sheet: "Data",
      data: [headings(report.columns), ...data],
      columns: report.columns.map((name, index) => ({
        width:
          index === 0 ||
          [
            "Actor",
            "Action",
            "Prompt",
            "Record",
            "Event ID",
            "Reference",
          ].includes(name)
            ? 42
            : 20,
      })),
    },
    {
      sheet: "Report",
      data: [
        headings([report.title]),
        ...report.context.map((value): Row => [
          { type: String, value: clean(value), wrap: true },
        ]),
      ],
      columns: [{ width: 92 }],
    },
  ]).toBuffer();
}

async function pdf(report: Report) {
  const doc = new PDFDocument({
    size: "A4",
    margin: 44,
    info: { Title: report.title, Author: "Proctara" },
  });
  const output = buffer(doc);
  const ink = "#172033",
    muted = "#475569",
    accent = "#4338CA";
  doc.registerFont("regular", resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"));
  doc.registerFont("bold", resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"));
  let page = 0;
  function header() {
    doc
      .font("bold")
      .fontSize(10)
      .fillColor(accent)
      .text("PROCTARA     /     PRIVATE REPORT", 44, 36, { lineBreak: false });
    doc
      .font("regular")
      .fontSize(9)
      .fillColor(muted)
      .text(String(++page), 512, 36, { width: 38, align: "right" });
    doc.moveTo(44, 58).lineTo(551, 58).strokeColor("#DDE2EC").stroke();
    doc.x = 44;
    doc.y = 75;
  }
  header();
  doc.font("bold").fontSize(21).fillColor(ink).text(report.title).moveDown(0.5);
  for (const line of report.context)
    doc
      .font("regular")
      .fontSize(9)
      .fillColor(muted)
      .text(clean(line), { lineGap: 2 })
      .moveDown(0.4);
  doc.moveDown(0.7);
  doc
    .font("bold")
    .fillColor(accent)
    .fontSize(11)
    .text(
      report.rows.length === 1 ? "1 record" : report.rows.length + " records",
    )
    .moveDown(0.8);
  for (const row of report.rows) {
    const heading = clean(String(row[0]));
    const detail = row
      .slice(1)
      .map((v, i) => {
        const label = report.columns[i + 1];
        const separator =
          i === 0
            ? ""
            : label === "Reference" || label === "Event ID"
              ? "\n"
              : "     •     ";
        return separator + label + "   " + clean(String(v));
      })
      .join("");
    const height =
      doc.font("bold").fontSize(10).heightOfString(heading) +
      doc.font("regular").fontSize(9).heightOfString(detail, { lineGap: 2 }) +
      30;
    if (doc.y + Math.min(660, height) > 790) {
      doc.addPage();
      header();
    }
    doc.font("bold").fontSize(10).fillColor(ink).text(heading).moveDown(0.4);
    doc
      .font("regular")
      .fontSize(9)
      .fillColor(muted)
      .text(detail, { lineGap: 2 })
      .moveDown(0.7);
    doc
      .moveTo(44, doc.y)
      .lineTo(551, doc.y)
      .strokeColor("#E2E8F0")
      .stroke()
      .moveDown(0.8);
  }
  doc.end();
  return output;
}

export async function render(report: Report, format: Input["format"]) {
  switch (format) {
    case "csv":
      return { body: csv(report), contentType: "text/csv; charset=utf-8" };
    case "xlsx":
      return {
        body: await xlsx(report),
        contentType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      };
    case "pdf":
      return { body: await pdf(report), contentType: "application/pdf" };
  }
}
