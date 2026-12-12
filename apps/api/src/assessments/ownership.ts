import type { Tx } from "../identity/tenancy.js";
import { IdentityError } from "../identity/errors.js";

// Caller holds the same organization lock as draft creation and archival.
export async function requireResolvedOwnership(
  tx: Tx,
  organizationId: string,
  ownerId: string,
) {
  if (
    await tx.assessmentDraft.findFirst({
      where: { organizationId, ownerId, archivedAt: null },
      select: { id: true },
    })
  )
    throw new IdentityError(
      409,
      "ACTIVE_ASSESSMENTS",
      "This instructor must archive or delete active drafts before removal or a role change. You can suspend access immediately.",
    );
}
