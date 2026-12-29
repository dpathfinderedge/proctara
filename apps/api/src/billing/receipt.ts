import { createRequire } from "node:module";
import { buffer } from "node:stream/consumers";
import PDFDocument from "pdfkit";
import { formatBillingAmount, type paymentSummary } from "@proctara/contracts";
import type { z } from "zod";

const resolve = createRequire(import.meta.url).resolve;
const ink = "#172033",
  muted = "#475569",
  indigo = "#4338CA";
const date = (iso: string) => iso.slice(0, 19).replace("T", " ") + " UTC";

export class PaymentReceipt {
  constructor(
    readonly item: z.infer<typeof paymentSummary>,
    readonly workspaceName: string | null,
  ) {}

  get filename() {
    return "proctara-receipt-" + this.item.receiptId + ".pdf";
  }

  async pdf() {
    const { receiptId, paidAt, tier, price, periodStart, periodEnd } =
      this.item;
    const doc = new PDFDocument({
      size: "A4",
      margin: 44,
      info: { Title: "Payment receipt", Author: "Proctara" },
    });
    const output = buffer(doc);
    doc.registerFont("regular", resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf"));
    doc.registerFont(
      "bold",
      resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf"),
    );
    const label = (
      text: string,
      x: number,
      y: number,
      size: number,
      color = ink,
      bold = false,
    ) => {
      doc
        .font(bold ? "bold" : "regular")
        .fontSize(size)
        .fillColor(color)
        .text(text, x, y, { lineBreak: false });
    };
    doc.roundedRect(44, 44, 27, 27, 7).fill(indigo);
    label("P", 52, 48, 15, "#FFFFFF", true);
    label("Proctara", 81, 47, 16, ink, true);
    label("Payment receipt", 44, 110, 25, ink, true);
    label("Receipt ID", 44, 156, 10, muted);
    label(receiptId, 135, 156, 10);
    doc.roundedRect(44, 204, 507, 102, 12).fill("#EEF2FF");
    label("Amount paid", 64, 223, 11, indigo, true);
    label(formatBillingAmount(price), 64, 245, 22, ink, true);
    const plan = tier.charAt(0).toUpperCase() + tier.slice(1);
    const rows = [
      ["Paid on", date(paidAt)],
      [
        "Subscription",
        plan + " · " + (price.cadence === "annual" ? "Annual" : "Monthly"),
      ],
      ["Period starts", date(periodStart)],
      ["Period ends", date(periodEnd)],
    ] as const;
    rows.forEach(([title, value], i) => {
      const y = 350 + i * 54;
      label(title, 44, y, 11, muted);
      label(value, 223, y, 11, ink, true);
      doc
        .moveTo(44, y + 33)
        .lineTo(551, y + 33)
        .strokeColor("#DDE2EC")
        .stroke();
    });
    if (this.workspaceName) {
      label("Workspace at payment", 44, 580, 11, muted);
      // A display name must not introduce new lines or direction overrides.
      const name = this.workspaceName
        .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
        .replace(/\s+/g, " ")
        .trim();
      doc
        .font("bold")
        .fontSize(11)
        .fillColor(ink)
        .text(name, 44, 604, { width: 507, height: 110, ellipsis: true });
    }
    doc.moveTo(44, 736).lineTo(551, 736).strokeColor("#DDE2EC").stroke();
    label("Keep this receipt for your records.", 44, 751, 10, muted);
    label("Proctara", 498, 751, 10, indigo, true);
    doc.end();
    return output;
  }
}
