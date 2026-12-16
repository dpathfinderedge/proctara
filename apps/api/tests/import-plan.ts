import { PrismaPg } from "@prisma/adapter-pg";
import { z } from "zod";
import { PrismaClient } from "../src/generated/prisma/client.js";

// Invoked only by Playwright. Never expose a plan switch through the HTTP API.
const connectionString = z.url().parse(process.env.DATABASE_URL);
const url = new URL(connectionString);
if (
  process.env.APP_ENV !== "test" ||
  !["127.0.0.1", "localhost"].includes(url.hostname) ||
  url.port !== "55432" ||
  url.pathname !== "/proctara"
)
  throw Error("Expected isolated Playwright database.");
const email = z
  .string()
  .regex(/^[a-f0-9-]{36}@example\.test$/)
  .parse(process.argv[2]);
const action = z.enum(["enable", "restore"]).parse(process.argv[3]);
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
try {
  await db.$transaction(async (tx) => {
    const admin = await tx.user.findUniqueOrThrow({
      where: { email },
      select: { id: true },
    });
    const id = "import-test-" + admin.id;
    const org = await tx.organization.findFirstOrThrow({
      where: {
        createdBy: admin.id,
        name: "North Training",
        planId: action === "enable" ? "free" : id,
      },
      select: { id: true },
    });
    if (action === "enable")
      await tx.plan.create({ data: { id, bankImports: true, bankLimit: 7 } });
    await tx.organization.update({
      where: { id: org.id },
      data: { planId: action === "enable" ? id : "free" },
    });
    if (action === "restore") {
      await tx.plan.delete({ where: { id } });
      for (const name of ["Alex Morgan", "Jordan Park"]) {
        const learner = await tx.user.create({
          data: {
            id: crypto.randomUUID(),
            name,
            email: crypto.randomUUID() + "@example.test",
            emailVerified: true,
          },
        });
        await tx.membership.create({
          data: { userId: learner.id, organizationId: org.id, role: "learner" },
        });
      }
    }
  });
} finally {
  await db.$disconnect();
}
