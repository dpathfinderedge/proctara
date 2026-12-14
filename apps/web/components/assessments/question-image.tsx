import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { control } from "@/components/ui/styles";
import { command } from "@/lib/identity";
import { uploadImage, status } from "@/lib/upload-image";
import type { Question } from "./question-sheet";

type Props = {
  q: Question;
  change: (q: Question) => void;
  organizationId: string;
  userId: string;
  draftId: string;
  preview: boolean;
  uploading: boolean;
  setUploading: (busy: boolean) => void;
};
export function QuestionImage({
  q,
  change,
  organizationId,
  userId,
  draftId,
  preview,
  uploading,
  setUploading,
}: Props) {
  const [error, setError] = useState("");
  const { image, ...withoutImage } = q;
  async function attach(file: File) {
    setUploading(true);
    setError("");
    try {
      const assetId = await uploadImage(file, organizationId, {
        purpose: "question",
        draftId,
      });
      change({ ...q, image: { id: assetId, alt: "" } });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed. Try again.");
    } finally {
      setUploading(false);
    }
  }
  if (!image) {
    if (preview) return null;
    return (
      <div>
        <label className="cursor-pointer rounded-xl border border-dashed border-input p-3 text-primary hover:bg-accent focus-within:ring-2 focus-within:ring-primary">
          <span className="flex flex-wrap items-center gap-2">
            <ImagePlus size={17} />
            {uploading ? "Uploading…" : "Attach image"}
            <span className="text-xs font-normal text-muted-foreground">
              PNG or JPEG · Up to 5 MiB
            </span>
          </span>
          <input
            aria-label="Attach image"
            className="sr-only"
            type="file"
            accept="image/png,image/jpeg"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void attach(file);
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3 rounded-xl border border-border p-3">
      <ImageDisplay
        image={image}
        organizationId={organizationId}
        userId={userId}
        draftId={draftId}
      />{" "}
      {!preview && (
        <>
          <label>
            Image description
            <input
              className={control}
              value={image.alt}
              maxLength={1000}
              placeholder="Describe the relevant details for screen readers"
              onChange={(event) =>
                change({ ...q, image: { ...image, alt: event.target.value } })
              }
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs">Save within an hour to keep new images.</p>
            <Button variant="danger" onClick={() => change(withoutImage)}>
              <Trash2 size={15} />
              Remove image
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
export function ImageDisplay({
  image,
  organizationId,
  userId,
  draftId,
}: Pick<Props, "organizationId" | "userId" | "draftId"> & {
  image: NonNullable<Question["image"]>;
}) {
  const id = image?.id;
  const result = useQuery({
    queryKey: ["question-image", organizationId, userId, draftId, id],
    enabled: !!id,
    gcTime: 0,
    retry: false,
    queryFn: async () =>
      status.parse(
        await command("assets/" + id, "GET", undefined, organizationId),
      ),
    refetchInterval: ({ state }) =>
      state.error
        ? false
        : state.data?.state === "ready"
          ? 45000
          : state.data?.state === "scanning"
            ? 3000
            : false,
  });
  return (
    <>
      {" "}
      {result.error ? (
        <p role="alert">Image unavailable. Please retry later.</p>
      ) : result.data?.state === "ready" && result.data.url ? (
        <img
          src={result.data.url}
          alt={image.alt}
          referrerPolicy="no-referrer"
          className="max-h-96 max-w-full justify-self-center rounded-lg object-contain"
        />
      ) : result.data && ["rejected", "deleted"].includes(result.data.state) ? (
        <p role="alert">Image rejected. Remove it and try a different file.</p>
      ) : (
        <p role="status">Checking image…</p>
      )}
    </>
  );
}
