# Proctara

M01 supplies the Next.js web application, Express API, and independent BullMQ worker. The public status page reads API readiness on the server. Development shell previews contain layout examples only.

## Local setup

Use the Node version in `.node-version`, pnpm from the root `packageManager` field, and Docker Compose v2. From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
docker compose up --wait -d
pnpm db:deploy
pnpm build
pnpm dev
```

On Windows use `Copy-Item` for the two file copies. Visit http://localhost:3000. The API exposes `/api/v1/health`, `/api/v1/ready` and `/api/v1/openapi.json` on port 4000. Readiness requires a successful SQL query and Redis PING. Queue workers use a per-environment prefix. Stop local services with `docker compose stop` to retain data.

## Checks and migrations

`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` and `pnpm build` run from the root. `pnpm db:generate` regenerates the ignored Prisma client. The first migration establishes migration history without creating domain tables. Use `pnpm --filter @proctara/api db:migrate --name <change>` only against a disposable development database. Review and commit the SQL. Apply reviewed migrations with `pnpm db:deploy`. For this baseline an application rollback needs no database change. Forward-fix later migrations after reviewing their impact.

CI provisions isolated PostgreSQL and Redis, checks a real queue job and runs Playwright against an API connected to those services. To reproduce locally, start a separate Compose project with `PG_HOST_PORT=55433`, `REDIS_HOST_PORT=56380` and `docker compose -p proctara-test up --wait -d`. In your shell set `APP_ENV=test`, `DATABASE_URL` and `REDIS_URL` to those isolated ports using the Compose credentials, plus `WEB_ORIGIN=http://localhost:3000`. Run `pnpm db:deploy`, `pnpm build`, `pnpm test:services`, `pnpm exec playwright install chromium` and `pnpm test:e2e`. The harness starts its own API and development web server on ports 4100 and 3100. Stop the test project with `docker compose -p proctara-test stop`.

## Hosted environments

Vercel serves the web app with a server-side API origin. Railway runs the API and worker as separate processes with `pnpm --filter @proctara/api start` and `start:worker`, and supplies Redis. Set the exact HTTPS web origin and distinct database and Redis credentials per environment. Use isolated Neon databases for staging and production and a direct migration connection where required. Cloudflare DNS maps the approved application domains. Private R2 buckets and scoped credentials, Resend sender verification and sandbox delivery, Paystack test keys and signed webhooks, and Sentry DSNs with redaction require configuration during their respective integrations. No hosted resources or live credentials are required for local setup.
