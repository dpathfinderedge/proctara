import { config } from "dotenv";
import { z } from "zod";
config({ path: "../../.env", quiet: true });
const origin = z
  .url({ protocol: /^https?$/ })
  .refine(
    (value) => new URL(value).origin === value,
    "Expected an origin without a path",
  );
const optionalSetting = (value: unknown) => (value === "" ? undefined : value);
const planCode = z.string().regex(/^PLN_[A-Za-z0-9_-]{4,100}$/);
const planMap = z
  .strictObject({
    starter_monthly: planCode,
    starter_annual: planCode,
    professional_monthly: planCode,
    professional_annual: planCode,
  })
  .refine(
    (mapping) => new Set(Object.values(mapping)).size === 4,
    "Separate test plans are required",
  );
export const environment = z
  .object({
    APP_ENV: z.enum(["development", "test", "staging", "production"]),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    WEB_ORIGIN: origin,
    TRUSTED_PROXY_CIDRS: z
      .string()
      .default("")
      .transform((value) =>
        value
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z
            .union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])
            .refine(
              (value) => !value.endsWith("/0"),
              "Specify individual ingress networks",
            ),
        ),
      ),
    PAYSTACK_TEST_PLANS: z.preprocess(
      optionalSetting,
      z
        .string()
        .max(1024)
        .transform((v, ctx): unknown => {
          try {
            return JSON.parse(v);
          } catch {
            ctx.addIssue({
              code: "custom",
              message: "Invalid test plan mapping",
            });
            return z.NEVER;
          }
        })
        .pipe(planMap)
        .optional(),
    ),
    PAYSTACK_TEST_SECRET_KEY: z.preprocess(
      optionalSetting,
      z
        .string()
        .regex(/^sk_test_[A-Za-z0-9_-]{16,128}$/)
        .optional(),
    ),
    PAYSTACK_TEST_WEBHOOK_SECRET: z.preprocess(
      optionalSetting,
      z
        .string()
        .regex(/^whsec_[A-Za-z0-9_+/=-]{16,256}$/)
        .optional(),
    ),
    PAYSTACK_TEST_AMOUNT_KOBO: z.preprocess(
      optionalSetting,
      z.coerce.number().int().min(5000).max(1000000).optional(),
    ),
    AUTH_SECRET: z.string().min(32),
    MAIL_MODE: z.enum(["mailpit", "resend"]).default("mailpit"),
    MAIL_FROM: z.email().default("accounts@proctara.test"),
    ENTERPRISE_SALES_EMAIL: z.preprocess(optionalSetting, z.email().optional()),
    MAILPIT_PORT: z.coerce.number().int().min(1).max(65535).default(51025),
    RESEND_API_KEY: z.string().min(1).optional(),
    WEBCAM_INTERVAL_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(600)
      .default(60),
    EVIDENCE_RETENTION_HOURS: z.coerce
      .number()
      .int()
      .min(1)
      .max(168)
      .default(24),
    R2_ENDPOINT: z.url().optional(),
    R2_BUCKET: z.string().min(1).optional(),
    R2_ACCESS_KEY_ID: z.string().min(1).optional(),
    R2_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    QPDF_PATH: z.string().min(1).optional(),
    CLAMAV_HOST: z.string().min(1).optional(),
    CLAMAV_PORT: z.coerce.number().int().min(1).max(65535).default(3310),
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
    (v) =>
      !v.PAYSTACK_TEST_PLANS ||
      (v.PAYSTACK_TEST_AMOUNT_KOBO ?? 10000) === 10000,
    "Recurring fixtures require NGN 100",
  )
  .refine(
    (v) =>
      (!v.PAYSTACK_TEST_SECRET_KEY &&
        !v.PAYSTACK_TEST_WEBHOOK_SECRET &&
        !v.PAYSTACK_TEST_PLANS) ||
      (!!v.PAYSTACK_TEST_SECRET_KEY &&
        ["development", "test"].includes(v.APP_ENV)),
    "Paystack tests require a test key and a development or test environment",
  )
  .refine(
    (v) => v.MAIL_MODE !== "resend" || !!v.RESEND_API_KEY,
    "Resend requires a server-side key",
  )
  .refine(
    (v) =>
      !["staging", "production"].includes(v.APP_ENV) ||
      (v.MAIL_MODE === "resend" &&
        !v.MAIL_FROM.endsWith(".test") &&
        !v.AUTH_SECRET.startsWith("local-only")),
    "Hosted environments require a verified sender, Resend and a private secret",
  )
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
