import { readEnvironment } from "../config.js";
import { services } from "../services.js";
import { z } from "zod";
const input = z
  .tuple([z.literal("--grant-first-platform-admin"), z.email()])
  .parse(process.argv.slice(2));
const dependencies = services(readEnvironment());
try {
  await dependencies.db.$transaction(async (tx) => {
    await tx.$executeRaw`LOCK TABLE "PlatformPrivilege" IN EXCLUSIVE MODE`;
    if (await tx.platformPrivilege.count())
      throw Error("Platform bootstrap already completed.");
    const user = await tx.user.findUnique({
      where: { email: input[1].toLowerCase() },
    });
    if (!user?.emailVerified || !user.twoFactorEnabled || user.disabled)
      throw Error(
        "An active, verified account with enrolled two-factor authentication is required.",
      );
    await tx.platformPrivilege.create({ data: { userId: user.id } });
    await tx.session.deleteMany({ where: { userId: user.id } });
    await tx.auditEvent.create({
      data: { action: "platform.bootstrap", targetId: user.id },
    });
  });
} finally {
  await dependencies.close();
}
