import { z } from "zod";
import { command } from "./identity";
export const status = z.object({
  id: z.uuid(),
  state: z.string(),
  url: z.url().nullable(),
});
export async function uploadImage(
  file: File,
  organizationId: string,
  target:
    { purpose: "logo" | "avatar" } | { purpose: "question"; draftId: string },
) {
  if (
    !["image/png", "image/jpeg"].includes(file.type) ||
    file.size > 5242880 ||
    file.size < 1
  )
    throw Error("Choose a PNG or JPEG up to 5 MB.");
  const reservation = z
    .object({ id: z.uuid(), url: z.url() })
    .parse(
      await command(
        "assets",
        "POST",
        { ...target, contentType: file.type, bytes: file.size },
        organizationId,
      ),
    );
  const response = await fetch(reservation.url, {
    method: "PUT",
    headers: { "Content-Type": file.type },
    body: file,
    credentials: "omit",
  });
  if (!response.ok) throw Error("Upload failed. Please try again.");
  await command(`assets/${reservation.id}/submit`, "POST", {}, organizationId);
  return reservation.id;
}
