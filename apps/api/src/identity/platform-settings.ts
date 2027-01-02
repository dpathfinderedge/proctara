import { defaultsDecision, platformSettings } from "@proctara/contracts";
import { verifyOperator } from "./platform.js";
import { audit, type Tx, type Actor } from "./tenancy.js";
import { IdentityError } from "./errors.js";

async function snapshot(tx: Tx) {
  const [current, ...previous] = (
    await tx.platformDefaults.findMany({
      orderBy: { revision: "desc" },
      take: 5,
      select: {
        revision: true,
        createdAt: true,
        defaultDurationMinutes: true,
        defaultAttempts: true,
        defaultShuffle: true,
      },
    })
  ).map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
  return platformSettings.parse({ current, previous });
}
export async function readPlatformSettings(tx: Tx, actor: Actor) {
  await verifyOperator(tx, actor);
  const data = await snapshot(tx);
  await audit(
    tx,
    actor.user.id,
    null,
    "platform.settings.viewed",
    String(data.current.revision),
  );
  return data;
}
function conflict() {
  return new IdentityError(
    409,
    "SETTINGS_CHANGED",
    "Defaults have changed. Reload the page and review the latest revision.",
  );
}
export async function reviseSettings(tx: Tx, actor: Actor, input: unknown) {
  await verifyOperator(tx, actor);
  const { revision, defaults } = defaultsDecision.parse(input);
  const { current } = await snapshot(tx);
  if (current.revision !== revision) throw conflict();
  if (
    current.defaultAttempts === defaults.defaultAttempts &&
    current.defaultDurationMinutes === defaults.defaultDurationMinutes &&
    current.defaultShuffle === defaults.defaultShuffle
  )
    throw new IdentityError(
      409,
      "SETTINGS_UNCHANGED",
      "Change at least one default before saving.",
    );
  // Concurrent reviewers of the same revision compete for a single primary key.
  const next = revision + 1;
  const { count } = await tx.platformDefaults.createMany({
    data: [{ ...defaults, revision: next }],
    skipDuplicates: true,
  });
  if (!count) throw conflict();
  await audit(
    tx,
    actor.user.id,
    null,
    "platform.settings.updated",
    String(next),
  );
  return snapshot(tx);
}
