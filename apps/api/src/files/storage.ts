import {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Environment } from "../config.js";
import { IdentityError } from "../identity/errors.js";
export function storage(env: Environment) {
  if (
    !env.R2_ENDPOINT ||
    !env.R2_BUCKET ||
    !env.R2_ACCESS_KEY_ID ||
    !env.R2_SECRET_ACCESS_KEY ||
    !env.CLAMAV_HOST
  )
    throw new IdentityError(
      503,
      "STORAGE_UNAVAILABLE",
      "Private uploads are temporarily unavailable.",
    );
  const client = new S3Client({
    region: "auto",
    endpoint: env.R2_ENDPOINT,
    credentials: {
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    },
    maxAttempts: 2,
  });
  const Bucket = env.R2_BUCKET;
  return {
    upload: (
      Key: string,
      ContentType: string,
      ContentLength: number,
      expiresIn = 300,
    ) =>
      getSignedUrl(
        client,
        new PutObjectCommand({ Bucket, Key, ContentType, ContentLength }),
        { expiresIn },
      ),
    download: (Key: string, expiresIn = 60, attachment = false) =>
      getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key,
          ...(attachment
            ? { ResponseContentDisposition: "attachment" }
            : { ResponseContentType: "image/png" }),
          ResponseCacheControl: "private, no-store",
        }),
        { expiresIn },
      ),
    async read(Key: string, expected: number) {
      const result = await client.send(new GetObjectCommand({ Bucket, Key }), {
        abortSignal: AbortSignal.timeout(15000),
      });
      if (result.ContentLength !== expected || !result.Body)
        throw Error("Upload size differs from reservation");
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
        total += chunk.length;
        if (total > expected) throw Error("Upload exceeds reservation");
        chunks.push(Buffer.from(chunk));
      }
      if (total !== expected) throw Error("Incomplete upload");
      return Buffer.concat(chunks);
    },
    async write(Key: string, Body: Buffer, ContentType = "image/png") {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key,
          Body,
          ContentType,
          CacheControl: "private, no-store",
        }),
        { abortSignal: AbortSignal.timeout(15000) },
      );
    },
    async remove(Key: string) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }), {
        abortSignal: AbortSignal.timeout(15000),
      });
    },
    close: () => client.destroy(),
  };
}
