import type { z } from "zod";
import type { oversightQuery } from "@proctara/contracts";
import { workspace, type Tx, type Actor } from "../identity/tenancy.js";

// Keep admin reads independent of the authoring projections, including version keys.
export async function listOversight(
  tx: Tx,
  actor: Actor,
  query: z.infer<typeof oversightQuery>,
) {
  const member = await workspace(tx, actor, actor.activeOrganizationId, true);
  const search = { contains: query.q ?? "", mode: "insensitive" as const };
  const rows = await tx.assessmentDraft.findMany({
    where: {
      organizationId: member.organizationId,
      ...(query.status === "all"
        ? {}
        : { archivedAt: query.status === "archived" ? { not: null } : null }),
      ...(query.status === "draft"
        ? { versions: { none: {} } }
        : query.status === "published"
          ? { versions: { some: {} } }
          : {}),
      ...(query.q
        ? { OR: [{ title: search }, { owner: { user: { name: search } } }] }
        : {}),
      ...(query.after ? { id: { gt: query.after } } : {}),
    },
    orderBy: { id: "asc" },
    take: 21,
    select: {
      id: true,
      title: true,
      archivedAt: true,
      owner: { select: { user: { select: { name: true } } } },
      versions: {
        orderBy: { number: "desc" },
        take: 1,
        select: { number: true, publishedAt: true, questionCount: true },
      },
    },
  });
  return {
    items: rows.slice(0, 20).map((row) => ({
      id: row.id,
      title: row.title,
      instructor: row.owner.user.name,
      status: row.archivedAt
        ? "archived"
        : row.versions.length
          ? "published"
          : "draft",
      latest: row.versions[0] ?? null,
    })),
    next: rows.length > 20 ? (rows[19]?.id ?? null) : null,
  };
}
