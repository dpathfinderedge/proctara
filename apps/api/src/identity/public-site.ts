import { createHmac } from "node:crypto";
import type { Router } from "express";
import type { Redis } from "ioredis";
import { z } from "zod";
import { publicSite, publicInquiry, inquiryReceipt } from "@proctara/contracts";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { Environment } from "../config.js";
import { salesDestination } from "../billing/sales-destination.js";
import { catalog } from "../billing/overview.js";
import { IdentityError } from "./errors.js";
import { enqueueMail } from "./mail.js";

const empty = z.strictObject({});
const topics = {
  demo: "Product demo",
  pricing: "Plan comparison",
  enterprise: "Enterprise inquiry",
};

export function registerPublicSite(
  api: Router,
  db: PrismaClient,
  redis: Redis,
  env: Environment,
) {
  api.get("/identity/public/site", async (req, res) => {
    empty.parse(req.query);
    const data = await db.$transaction(
      async (tx) => {
        const destination = await salesDestination(tx, env);
        return publicSite.parse({
          catalog: await catalog(tx, env.APP_ENV, new Date()),
          contact: !destination
            ? "unavailable"
            : destination.preview
              ? "preview"
              : "available",
        });
      },
      { isolationLevel: "RepeatableRead" },
    );
    res.json({ data });
  });
  api.post("/identity/public/inquiries", async (req, res) => {
    empty.parse(req.query);
    const input = publicInquiry.parse(req.body);
    const key = (kind: string, value: string) =>
      "proctara:" +
      env.APP_ENV +
      ":public-inquiries:" +
      kind +
      ":" +
      createHmac("sha256", env.AUTH_SECRET).update(value).digest("hex");
    // Count across instances. Keep identifiers out of Redis keys and never
    // allow a submitted address to determine the recipient.
    async function limit(kind: string, value: string, max: number) {
      const name = key(kind, value);
      const result = await redis
        .multi()
        .incr(name)
        .expire(name, 600, "NX")
        .exec();
      const count = result?.[0]?.[1];
      if (typeof count !== "number" || result?.[1]?.[0])
        throw Error("Inquiry limiter unavailable");
      if (count > max)
        throw new IdentityError(
          429,
          "INQUIRY_LIMIT",
          "Too many requests. Try again in ten minutes.",
          600,
        );
    }
    await limit("ip", req.ip ?? "unknown", 10);
    await limit("email", input.email.toLowerCase(), 2);
    const destination = await salesDestination(db, env);
    if (!destination)
      throw new IdentityError(
        503,
        "INQUIRIES_UNAVAILABLE",
        "Inquiries are temporarily unavailable.",
      );
    const { preview, to } = destination;
    await enqueueMail(db, env.AUTH_SECRET, {
      to,
      subject: "Proctara website · " + topics[input.interest],
      text: [
        "Unverified website inquiry",
        topics[input.interest],
        "Learners: " + input.learners,
        "Contact: " + input.email,
      ].join("\n"),
      publicContact: { preview },
    });
    res.json({ data: inquiryReceipt.parse({ queued: true, preview }) });
  });
}
