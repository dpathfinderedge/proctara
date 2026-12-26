import { checkBilling } from "./billing.js";
import { noticeSubscription } from "../src/assignments/live.js";
import { notices, readNotice } from "../src/identity/notices.js";
import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEnvironment } from "../src/config.js";
import { services } from "../src/services.js";
import { principal, provision, changeMember } from "../src/identity/tenancy.js";
import {
  createCohort,
  updateCohort,
  listCohorts,
  listLearners,
  changeRoster,
} from "../src/identity/cohorts.js";
import {
  readSettings,
  saveSettings,
  listAudit,
  dashboard,
} from "../src/identity/organization.js";

test("cohorts enforce tenant integrity, eligibility, permissions, notices and concurrent quotas", async () => {
  const env = readEnvironment();
  if (env.APP_ENV !== "test") throw Error("Use isolated test services.");
  const deps = services(env),
    db = deps.db;
  try {
    async function account() {
      const id = randomUUID();
      await db.user.create({
        data: {
          id,
          name: "Organization fixture",
          email: id + "@example.test",
          emailVerified: true,
        },
      });
      await db.session.create({
        data: {
          id,
          userId: id,
          token: randomUUID(),
          expiresAt: new Date(Date.now() + 3600000),
        },
      });
      return id;
    }
    const adminId = await account(),
      otherId = await account(),
      instructorId = await account(),
      learnerId = await account();
    const make = (id: string) =>
      db.$transaction(async (tx) =>
        provision(
          tx,
          await principal(tx, id),
          "Organization fixture",
          randomUUID(),
        ),
      );
    const org = await make(adminId),
      other = await make(otherId);
    const admin = await principal(db, adminId),
      outsider = await principal(db, otherId);
    const feed = {
      feed: "notices" as const,
      userId: adminId,
      organizationId: org.id,
    };
    const subscribe = (input: Parameters<typeof noticeSubscription>[2]) =>
      db.$transaction((tx) => noticeSubscription(tx, adminId, input));
    await expect(subscribe({ ...feed, userId: otherId })).rejects.toMatchObject(
      { code: "ACCESS_DENIED" },
    );
    await expect(
      subscribe({ ...feed, organizationId: other.id }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const currentFeed = await subscribe(feed);
    const firstNotice = (await notices(db, admin, {})).items[0];
    if (!firstNotice) throw Error("Expected a welcome notification");
    await expect(
      readNotice(db, outsider, firstNotice.id),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      notices(db, outsider, { after: firstNotice.id }),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await readNotice(db, admin, firstNotice.id);
    const firstRead = (await notices(db, admin, {})).items[0]?.readAt;
    expect(firstRead).toBeInstanceOf(Date);
    await readNotice(db, admin, firstNotice.id);
    expect((await notices(db, admin, {})).items[0]?.readAt).toEqual(firstRead);
    expect((await notices(db, admin, { unread: "true" })).items).toEqual([]);
    await db.notice.create({
      data: { userId: adminId, message: "Replacement" },
    });
    expect((await subscribe(feed)).version).not.toEqual(currentFeed.version);
    await db.notice.createMany({
      data: Array.from({ length: 10 }, () => ({
        userId: adminId,
        message: "Account update",
      })),
    });
    const recent = await notices(db, admin, {});
    if (!recent.next) throw Error("Expected older notifications");
    expect(recent.unread).toBe(11);
    const older = await notices(db, admin, { after: recent.next });
    expect(older.items.at(-1)?.id).toEqual(firstNotice.id);
    expect(
      new Set([...recent.items, ...older.items].map((item) => item.id)).size,
    ).toBe(12);
    await expect(
      db.$transaction((tx) =>
        createCohort(tx, admin, { name: "Denied Free", description: "" }),
      ),
    ).rejects.toMatchObject({ code: "PLAN_RESTRICTED" });
    const plan = await db.plan.create({
      data: {
        id: "test-" + randomUUID(),
        capabilities: ["cohortManagement"],
        cohortLimit: 1,
      },
    });
    await db.organization.updateMany({
      where: { id: { in: [org.id, other.id] } },
      data: { planId: plan.id },
    });
    const admissions = await Promise.allSettled(
      ["First", "Second"].map((name) =>
        db.$transaction((tx) =>
          createCohort(tx, admin, { name, description: "" }),
        ),
      ),
    );
    expect(admissions.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(admissions.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: "COHORT_LIMIT" },
    });
    const cohort = await db.cohort.findFirstOrThrow({
      where: { organizationId: org.id },
    });
    await expect(
      db.$transaction((tx) =>
        updateCohort(tx, outsider, cohort.id, { name: "Wrong tenant" }),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    const instructorMember = await db.membership.create({
      data: {
        userId: instructorId,
        organizationId: org.id,
        role: "instructor",
      },
    });
    const learnerMember = await db.membership.create({
      data: { userId: learnerId, organizationId: org.id, role: "learner" },
    });
    const foreignMember = await db.membership.create({
      data: { userId: learnerId, organizationId: other.id, role: "learner" },
    });
    await db.session.updateMany({
      where: { id: { in: [learnerId, instructorId] } },
      data: { activeOrganizationId: org.id },
    });
    const learner = await principal(db, learnerId),
      instructor = await principal(db, instructorId);
    await db.organization.update({
      where: { id: org.id },
      data: { planId: "free" },
    });
    await checkBilling(db, admin, outsider, instructor, learner);
    const directory = await db.$transaction((tx) =>
      listLearners(tx, instructor, { q: learnerId }),
    );
    expect(directory.items.map((row) => row.id)).toEqual([learnerMember.id]);
    await expect(
      db.$transaction((tx) => listLearners(tx, learner, {})),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) => listLearners(tx, instructor, {}, cohort.id)),
    ).rejects.toMatchObject({ code: "PLAN_RESTRICTED" });
    await db.organization.update({
      where: { id: org.id },
      data: { planId: plan.id },
    });
    await expect(
      db.$transaction((tx) => listLearners(tx, outsider, {}, cohort.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) => listCohorts(tx, learner, { archived: "false" })),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) =>
        changeRoster(tx, instructor, cohort.id, [learnerMember.id], false),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) =>
        changeRoster(tx, admin, cohort.id, [foreignMember.id], false),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.cohortMember.create({
        data: {
          organizationId: org.id,
          cohortId: cohort.id,
          membershipId: foreignMember.id,
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.$transaction((tx) =>
        changeRoster(tx, admin, cohort.id, [instructorMember.id], false),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.$transaction((tx) =>
      changeRoster(
        tx,
        admin,
        cohort.id,
        [learnerMember.id, learnerMember.id],
        false,
      ),
    );
    await db.$transaction((tx) =>
      changeRoster(tx, admin, cohort.id, [learnerMember.id], false),
    );
    expect(await db.notice.count({ where: { userId: learnerId } })).toBe(1);
    expect(
      (
        await db.$transaction((tx) =>
          listLearners(tx, instructor, {}, cohort.id),
        )
      ).items.map((r) => r.id),
    ).toEqual([learnerMember.id]);
    await db.$transaction((tx) =>
      changeMember(tx, admin, learnerMember.id, { active: false }),
    );
    expect(
      (
        await db.$transaction((tx) =>
          listLearners(tx, instructor, {}, cohort.id),
        )
      ).items,
    ).toHaveLength(0);
    await expect(
      db.$transaction((tx) =>
        changeRoster(tx, admin, cohort.id, [learnerMember.id], false),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.$transaction((tx) =>
      updateCohort(tx, admin, cohort.id, { archived: true }),
    );
    await expect(
      db.$transaction((tx) =>
        listCohorts(tx, instructor, { archived: "true" }),
      ),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await expect(
      db.$transaction((tx) => listLearners(tx, instructor, {}, cohort.id)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(
      (
        await db.$transaction((tx) =>
          listCohorts(tx, admin, { archived: "true" }),
        )
      ).items,
    ).toHaveLength(1);
    await expect(
      db.$transaction((tx) =>
        changeRoster(tx, admin, cohort.id, [learnerMember.id], true),
      ),
    ).rejects.toMatchObject({ code: "COHORT_ARCHIVED" });
    const replacement = await db.$transaction((tx) =>
      createCohort(tx, admin, { name: "Replacement", description: "" }),
    );
    await expect(
      db.$transaction((tx) =>
        updateCohort(tx, admin, cohort.id, { archived: false }),
      ),
    ).rejects.toMatchObject({ code: "COHORT_LIMIT" });
    await db.$transaction((tx) =>
      updateCohort(tx, admin, replacement.id, { archived: true }),
    );
    await db.$transaction((tx) =>
      updateCohort(tx, admin, cohort.id, { archived: false }),
    );
    await db.$transaction((tx) =>
      changeRoster(tx, admin, cohort.id, [learnerMember.id], true),
    );
    await db.$transaction((tx) =>
      changeMember(tx, admin, learnerMember.id, { active: true }),
    );
    const settings = await db.$transaction((tx) => readSettings(tx, admin));
    await db.$transaction((tx) =>
      saveSettings(tx, admin, {
        ...settings,
        timezone: "Africa/Lagos",
        cohortNotices: false,
      }),
    );
    await db.$transaction((tx) =>
      changeRoster(tx, admin, cohort.id, [learnerMember.id], false),
    );
    expect(await db.notice.count({ where: { userId: learnerId } })).toBe(1);
    await expect(
      db.$transaction((tx) => readSettings(tx, instructor)),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    expect(await db.$transaction((tx) => dashboard(tx, admin))).toMatchObject({
      activeMembers: 3,
      activeCohorts: 1,
      cohortLimit: 1,
      pendingInvitations: 0,
    });
    const log = await db.$transaction((tx) =>
      listAudit(tx, admin, { action: "cohort.created" }),
    );
    expect(log.items).toHaveLength(2);
    expect(log.items.every((r) => r.actor === "Organization fixture")).toBe(
      true,
    );
    expect(
      (
        await db.$transaction((tx) =>
          listAudit(tx, outsider, { action: "cohort.created" }),
        )
      ).items,
    ).toHaveLength(0);
    await expect(
      db.$transaction((tx) => listAudit(tx, instructor, {})),
    ).rejects.toMatchObject({ code: "ACCESS_DENIED" });
    await db.plan.update({ where: { id: plan.id }, data: { cohortLimit: 2 } });
    await db.$transaction((tx) =>
      updateCohort(tx, admin, replacement.id, { archived: false }),
    );
    await db.$transaction((tx) =>
      changeRoster(tx, admin, replacement.id, [learnerMember.id], false),
    );
    const overlapping = await db.$transaction((tx) =>
      listCohorts(tx, instructor, { archived: "false" }),
    );
    expect(overlapping.items.map((row) => row.memberCount)).toEqual([1, 1]);
    expect(
      (await db.$transaction((tx) => listLearners(tx, instructor, {}))).items,
    ).toHaveLength(1);
    await db.$transaction((tx) =>
      changeRoster(tx, admin, replacement.id, [learnerMember.id], true),
    );
    expect(
      (
        await db.$transaction((tx) =>
          listLearners(tx, instructor, {}, cohort.id),
        )
      ).items,
    ).toHaveLength(1);
    const candidates = [learnerMember.id, instructorMember.id];
    for (const id of candidates) {
      await db.$transaction((tx) =>
        changeMember(tx, admin, id, { active: false }),
      );
    }
    await db.plan.update({ where: { id: plan.id }, data: { memberLimit: 2 } });
    const seats = await Promise.allSettled(
      candidates.map((id) =>
        db.$transaction((tx) => changeMember(tx, admin, id, { active: true })),
      ),
    );
    expect(
      seats.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(seats.find((result) => result.status === "rejected")).toMatchObject({
      reason: { code: "MEMBER_LIMIT" },
    });
    expect(
      (await db.$transaction((tx) => dashboard(tx, admin))).activeMembers,
    ).toBe(2);
  } finally {
    await deps.close();
  }
}, 30000);
