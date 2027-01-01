import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import { readPlatformAudit } from "../src/identity/platform-audit.js";
import type { Actor, Tx } from "../src/identity/tenancy.js";

export async function checkPlatformAudit(
  tx: Tx,
  actor: Actor,
  organizationId: string,
  marker: string,
) {
  const operator = actor.user.id;
  const day = "2024-04-03";
  const query = { from: day, to: day, operator };
  const createdAt = new Date(day + "T00:00:00.000Z");
  const common = { actorId: operator, createdAt };
  const targetId = organizationId;
  const secret = "private-" + randomUUID();
  const seed = Array.from({ length: 23 }, () => ({
    ...common,
    id: randomUUID(),
    action: "platform.support.viewed",
    targetId,
  }));
  const foreignCursor = randomUUID();
  await tx.auditEvent.createMany({
    data: [
      ...seed,
      {
        ...common,
        createdAt: new Date(day + "T23:59:59.999Z"),
        action: "enterprise.limitsAssigned",
        organizationId,
        targetId: "957",
      },
      {
        ...common,
        action: "platform.organization.emergencySuspended",
        targetId,
      },
      { ...common, action: "platform.plan.revised", targetId: "42" },
      { ...common, action: "platform.payments.listed", targetId: "settled" },
      { ...common, action: "platform.payments.listed", targetId: secret },
      { ...common, action: "platform.plans.viewed", targetId: "professional" },
      {
        ...common,
        action: "platform.bootstrap",
        actorId: null,
        targetId: operator,
      },
      {
        ...common,
        action: "platform.support.viewed",
        targetId,
        createdAt: new Date("2024-04-04T00:00:00Z"),
      },
      {
        ...common,
        action: "platform.support.viewed",
        targetId,
        createdAt: new Date(createdAt.getTime() - 1),
      },
      {
        ...common,
        action: "platform.support.viewed",
        targetId,
        actorId: randomUUID(),
      },
      // Neither sharing an action prefix nor having no tenant is sufficient.
      {
        ...common,
        id: foreignCursor,
        action: "platform.support.viewed",
        organizationId,
        targetId,
      },
      { ...common, action: "enterprise.provisioned", targetId: secret },
      { ...common, action: "session.revoked", targetId: secret },
      { ...common, action: "platform.unrecognized", targetId: secret },
      {
        ...common,
        action: "assessment.published",
        organizationId,
        targetId: secret,
      },
    ],
  });
  const read = (input: unknown) => readPlatformAudit(tx, actor, input);
  const scoped = {
    ...query,
    activity: "support",
    q: organizationId.toUpperCase(),
  };
  const first = await read(scoped);
  expect(first.items).toHaveLength(20);
  expect(first.next).toBe(first.items.at(-1)?.id);
  const second = await read({ ...scoped, before: first.next });
  expect(second.next).toBeNull();
  expect([...first.items, ...second.items].map((e) => e.id)).toEqual(
    seed
      .map((e) => e.id)
      .sort()
      .reverse(),
  );
  for (const before of [foreignCursor, randomUUID()]) {
    await expect(read({ ...scoped, before })).rejects.toMatchObject({
      code: "ACCESS_DENIED",
    });
  }
  await expect(
    read({ ...query, before: first.next, activity: "billing" }),
  ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  const billing = await read({ ...query, activity: "billing" });
  expect(billing.items).toMatchObject([
    {
      action: "enterprise.limitsAssigned",
      organization: { id: organizationId },
      revision: "957",
    },
    { action: "platform.plan.revised", revision: "42", organization: null },
  ]);
  const match = await read({
    ...query,
    q: marker.toLowerCase(),
    activity: "enterprise.limitsAssigned",
  });
  expect(match.items).toEqual(billing.items.slice(0, 1));
  expect((await read({ ...query, q: "%" + marker })).items).toEqual([]);
  const security = await read({ ...query, activity: "security" });
  expect(security.items).toMatchObject([
    {
      action: "platform.organization.emergencySuspended",
      organization: { id: organizationId },
    },
  ]);
  const bootstrap = await read({
    from: day,
    to: day,
    activity: "platform.bootstrap",
  });
  expect(bootstrap.items).toContainEqual(
    expect.objectContaining({ actorId: null, targetOperator: operator }),
  );
  const access = await read({ ...query, activity: "access" });
  expect(access.items).toHaveLength(3);
  expect(access.items).toContainEqual(
    expect.objectContaining({ source: "settled" }),
  );
  expect(access.items).toContainEqual(
    expect.objectContaining({ tier: "professional" }),
  );
  const all = await read(query);
  const rest = await read({ ...query, before: all.next });
  expect(all.items.length + rest.items.length).toBe(29);
  const payload = JSON.stringify([
    all,
    rest,
    access,
    billing,
    security,
    bootstrap,
  ]);
  expect(payload).not.toContain(secret);
  expect(payload).not.toMatch(
    /@example|targetId|reason|session\.|unrecognized|assessment\.published|registrationKey|contactEmail/,
  );
  const actual = await read({
    operator,
    activity: "platform.support.receipt.missing",
  });
  expect(actual.items.length).toBeGreaterThan(0);
  const trail = await read({ operator, activity: "platform.audit.viewed" });
  expect(trail.items.length).toBeGreaterThan(0);
  const where = { actorId: operator, action: "platform.audit.viewed" };
  const before = await tx.auditEvent.count({ where });
  for (const invalid of [
    { activity: "session.revoked" },
    { before: "invalid" },
    { operator: "employee@example.test" },
    { from: "2024-02-30" },
    { from: "2025-01-01", to: "2024-01-01" },
    { operator: ["a", "b"] },
    { raw: "1" },
  ])
    await expect(read(invalid)).rejects.toThrow();
  expect(await tx.auditEvent.count({ where })).toBe(before);
  expect(
    await tx.auditEvent.count({
      where: { ...where, organizationId: null, targetId: "audit" },
    }),
  ).toBe(before);
}
