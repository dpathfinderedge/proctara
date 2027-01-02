import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { provision, type Actor, type Tx } from "../src/identity/tenancy.js";
import {
  readPlatformSettings,
  reviseSettings,
} from "../src/identity/platform-settings.js";
import { readPlatformAudit } from "../src/identity/platform-audit.js";

// Runs inside the directory test's rollback-only transaction.
export async function checkSettings(tx: Tx, actor: Actor) {
  const read = () => readPlatformSettings(tx, actor);
  const change = (body: unknown) => reviseSettings(tx, actor, body);
  const { current } = await read();
  const original = {
    defaultAttempts: current.defaultAttempts,
    defaultDurationMinutes: current.defaultDurationMinutes,
    defaultShuffle: current.defaultShuffle,
  };
  const key = randomUUID();
  const first = await provision(tx, actor, "First defaults fixture", key);
  const defaults = {
    defaultAttempts: 4,
    defaultDurationMinutes: 75,
    defaultShuffle: !original.defaultShuffle,
  };
  const input = { revision: current.revision, defaults, confirm: true };
  for (const invalid of [
    { ...input, confirm: false },
    { ...input, raw: true },
    ...[
      { defaultAttempts: 0 },
      { defaultAttempts: 21 },
      { defaultDurationMinutes: 1441 },
      { defaultDurationMinutes: true },
      { defaultShuffle: 1 },
      { planId: "enterprise" },
      { defaultReleasePolicy: "immediate" },
    ].map((extra) => ({ ...input, defaults: { ...defaults, ...extra } })),
  ])
    await expect(change(invalid)).rejects.toThrow();
  await expect(change({ ...input, defaults: original })).rejects.toMatchObject({
    code: "SETTINGS_UNCHANGED",
  });
  const result = await change(input);
  expect(result.current).toMatchObject({
    ...defaults,
    revision: current.revision + 1,
  });
  expect(result.previous[0]).toEqual(current);
  await expect(change(input)).rejects.toMatchObject({
    code: "SETTINGS_CHANGED",
  });
  expect(await provision(tx, actor, "Retry defaults fixture", key)).toEqual(
    first,
  );
  const second = await provision(
    tx,
    actor,
    "Second defaults fixture",
    randomUUID(),
  );
  for (const [id, expected] of [
    [first.id, original],
    [second.id, defaults],
  ] as const)
    expect(
      await tx.organization.findUniqueOrThrow({ where: { id } }),
    ).toMatchObject({
      ...expected,
      planId: "free",
      defaultReleasePolicy: "manual",
    });
  const events = await readPlatformAudit(tx, actor, {
    activity: "settings",
    operator: actor.user.id,
  });
  expect(events.items).toMatchObject([
    {
      action: "platform.settings.updated",
      revision: String(current.revision + 1),
      organization: null,
    },
  ]);
  expect(await read()).toEqual(result);
  expect(
    await tx.auditEvent.count({
      where: { action: "platform.settings.viewed", actorId: actor.user.id },
    }),
  ).toBe(2);
}
