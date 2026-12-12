"use client";
import { Button } from "@/components/ui/button";
import { control } from "@/components/ui/styles";
import { useState } from "react";
import { z } from "zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { command } from "@/lib/identity";
import { ActionForm } from "./form";
const status = z.object({
  id: z.uuid(),
  state: z.string(),
  url: z.url().nullable(),
});
const current = z.array(status.extend({ purpose: z.enum(["logo", "avatar"]) }));
export function PrivateImage({
  organizationId,
  userId,
  purpose,
}: {
  organizationId: string;
  userId: string;
  purpose: "logo" | "avatar";
}) {
  const client = useQueryClient();
  const [file, setFile] = useState<File | null>(null),
    [pending, setPending] = useState<string | null>(null),
    [confirm, setConfirm] = useState(false);
  const key = ["private-images", userId, organizationId];
  const images = useQuery({
    queryKey: key,
    queryFn: async () =>
      current.parse(await command("assets", "GET", undefined, organizationId)),
    refetchInterval: 45000,
    retry: false,
  });
  const upload = useQuery({
    queryKey: [...key, pending],
    enabled: !!pending,
    queryFn: async () =>
      status.parse(
        await command(`assets/${pending}`, "GET", undefined, organizationId),
      ),
    refetchInterval: (query) =>
      query.state.data?.state === "scanning" ? 2000 : false,
    retry: false,
  });
  const image =
    upload.data?.state === "ready"
      ? upload.data
      : images.data?.find((row) => row.purpose === purpose);
  return (
    <section>
      <h2>
        {purpose === "logo" ? "Organization logo" : "Workspace profile image"}
      </h2>
      <p>
        PNG or JPEG, up to 5 MB. Images remain private and are checked before
        use.
      </p>
      {image?.url && (
        <img
          src={image.url}
          alt={
            purpose === "logo" ? "Organization logo" : "Your workspace profile"
          }
          width={96}
          height={96}
          referrerPolicy="no-referrer"
        />
      )}
      {images.error && <p role="alert">{images.error.message}</p>}
      <ActionForm
        fields={[]}
        submit="Upload image"
        run={async () => {
          if (!file) throw Error("Choose an image first.");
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
                { purpose, contentType: file.type, bytes: file.size },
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
          await command(
            `assets/${reservation.id}/submit`,
            "POST",
            {},
            organizationId,
          );
          setPending(reservation.id);
          return "Uploaded. Validation is in progress.";
        }}
      >
        <label>
          Image file
          <input
            className={control}
            type="file"
            accept="image/png,image/jpeg"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
        </label>
      </ActionForm>
      {upload.data && (
        <p role="status">
          {upload.data.state === "ready"
            ? "Image validated and ready."
            : upload.data.state === "rejected"
              ? "Image could not be validated. Try a different image or retry later."
              : "Checking uploaded image…"}
        </p>
      )}
      {upload.error && <p role="alert">{upload.error.message}</p>}
      {image && (
        <>
          <Button variant="danger" onClick={() => setConfirm(true)}>
            Remove image
          </Button>
          {confirm && (
            <>
              <p>Remove this image from the workspace?</p>
              <ActionForm
                fields={[]}
                variant="danger"
                submit="Confirm image removal"
                run={async () => {
                  await command(
                    `assets/${image.id}`,
                    "DELETE",
                    undefined,
                    organizationId,
                  );
                  setPending(null);
                  setConfirm(false);
                  await client.invalidateQueries({ queryKey: key });
                }}
              />
              <Button onClick={() => setConfirm(false)}>Cancel</Button>
            </>
          )}
        </>
      )}
    </section>
  );
}
