import { config } from "dotenv";
import { z } from "zod";
config({ path: "../../.env", quiet: true });
const origin = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) => new URL(value).origin === value,
    "Expected an origin without a path",
  );
export const environment = z
  .object({
    APP_ENV: z.enum(["development", "test", "staging", "production"]),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: origin,
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    REDIS_URL: z
      .url({ protocol: /^rediss?$/ })
      .refine(
        (value) =>
          /^\/(\d+)?$/.test(new URL(value).pathname) ||
          new URL(value).pathname === "",
      ),
  })
  .refine(
    (value) =>
      !["production", "staging"].includes(value.APP_ENV) ||
      value.WEB_ORIGIN.startsWith("https://"),
    "Hosted web origins require HTTPS",
  );
export function readEnvironment() {
  const result = environment.safeParse(process.env);
  if (!result.success)
    throw new Error(
      "Invalid API configuration: " +
        result.error.issues
          .map((issue) => issue.path.join(".") || issue.message)
          .join(", "),
    );
  return result.data;
}
export type Environment = z.infer<typeof environment>;
