import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  alternativeResult,
  type assignmentRecipient,
} from "@proctara/contracts";
import type { z } from "zod";
import { apiRequest } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { toolsRow } from "@/components/ui/styles";
import type { Scope } from "./picker";

export function CameraDecision({
  userId,
  organizationId,
  assignmentId,
  recipient,
  open,
}: Scope & {
  assignmentId: string;
  recipient: z.infer<typeof assignmentRecipient>;
  open: boolean;
}) {
  const client = useQueryClient();
  const [decision, choose] = useState<"approved" | "declined" | null>(null);
  const save = useMutation({
    mutationFn: async (value: "approved" | "declined") =>
      alternativeResult.parse(
        await apiRequest(
          "assignments/" + assignmentId + "/camera-decisions",
          "POST",
          { membershipId: recipient.id, decision: value },
          organizationId,
        ),
      ),
    onSuccess: async () => {
      choose(null);
      await client.invalidateQueries({
        queryKey: ["assignments", organizationId, userId, assignmentId],
      });
    },
  });
  const status = recipient.cameraAlternative;
  return (
    <div className="my-2 grid w-full gap-2 rounded-xl border border-border bg-muted/30 p-4">
      <strong>
        {status
          ? "Browser-only alternative · " + status
          : "Webcam readiness only"}
      </strong>
      {status === "requested" && open && (
        <>
          <p>
            Approval keeps all browser rules for this learner and removes the
            camera requirement. Decisions are final for this assignment.
          </p>
          <div className={toolsRow}>
            {decision ? (
              <>
                <Button
                  variant={decision === "approved" ? "primary" : "danger"}
                  disabled={save.isPending}
                  onClick={() => save.mutate(decision)}
                >
                  {decision === "approved"
                    ? "Confirm approval"
                    : "Confirm decline"}
                </Button>
                <Button disabled={save.isPending} onClick={() => choose(null)}>
                  Cancel
                </Button>
              </>
            ) : (
              <>
                <Button onClick={() => choose("approved")}>
                  Approve browser only
                </Button>
                <Button onClick={() => choose("declined")}>
                  Decline request
                </Button>
              </>
            )}
          </div>
          {save.error && <p role="alert">{save.error.message}</p>}
        </>
      )}
    </div>
  );
}
