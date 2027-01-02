# Proctara

## Instructor progress updates

The organization plan must include `browserProctoring` for live progress and socket subscriptions. Without it, the instructor roster shows only completed attempts. Changes to this entitlement do not end Standard exams or discard saved work.

The active assignment roster uses Socket.IO over WebSocket at `/api/live` on the web origin. Forward WebSocket upgrades on that path to Express with the original Origin and session cookie. The local Next.js rewrite uses `API_ORIGIN`. Deployments must support persistent upgrades and use HTTPS. No extra credentials or database migration are required.

Each connection watches one assignment. Better Auth supplies the session and the API checks the selected organization, instructor membership and ownership before joining, before each notification and every 15 seconds while idle. The server sends only `progress:changed`. Clients fetch the authorized roster again on connection, reconnect and each notification.

API instances share committed progress changes, notice read updates and session or membership revocations over Redis Pub/Sub. Allow publish and subscribe on `proctara:<APP_ENV>:live:v1` and budget one extra Redis connection per API instance. Messages contain a process nonce, action and hashed room reference. Each receiving API rechecks authorization before sending a refresh hint. Revocations disconnect matching sockets immediately on receipt.

Redis delivery is best effort. The 30-second REST refresh and manual refresh cover missed updates, worker expiry and unavailable WebSockets. Sockets recheck access every 15 seconds. Validate upgrade forwarding and cross-instance delivery in staging before enabling live monitoring there.

Migration `20261221000100_monitoring_signals` adds a concurrent PostgreSQL index on organization and attempt. Run it outside an enclosing transaction. No backfill or coordinated application rollout is required. If an interrupted build leaves an invalid index, inspect its validity and remove only the invalid index concurrently before resolving and retrying the migration. The previous API remains compatible with the index.

With the isolated test services configured below, run `pnpm --filter @proctara/api exec vitest run tests/monitoring.test.ts` to measure roster reads. The timed fixture includes 1,000 synthetic recipients, 800 attempts, 16,000 snapshot records, 400 alerts and 400 review decisions. PostgreSQL computes the flagged attempts once per roster query. The test rolls back its fixtures. It reports service time in milliseconds across 24 sequential reads in one PostgreSQL transaction. Compare runs under similar conditions. These timings exclude HTTP, concurrent writes, image uploads and browser rendering.

Monitoring lists, roster pages, alerts, signal timelines, review history and socket access checks use a repeatable-read PostgreSQL snapshot. A response reflects committed data at the start of that read. The next refresh sees subsequent commits. Exam commands acquire a shared organization lock followed by exclusive locks on the assignment recipient and the latest attempt, if present. The recipient lock orders concurrent starts before an attempt exists. File commands, instructor mutations and eligibility changes retain exclusive organization locking.

With isolated test services, run `pnpm --filter @proctara/api exec vitest run tests/drafts.test.ts --disableConsoleIntercept` to see transaction timings. One scenario checks that the instructor sees a consistent roster while duplicate saves and submissions commit on separate connections.

The load scenario starts 100 independent learner sessions on a roster of 1,000 with one other learner already active. It measures four bursts of 100 commands each for start, save, read and submit. One of five connections holds an instructor snapshot throughout each burst. The log reports how many learner transactions started, the longest wait to enter a transaction and the total time including both roster reads. The test also replays submissions and checks persisted answers, grading work and audit records. These are service timings on isolated PostgreSQL. HTTP, network latency and hosted capacity require separate staging checks.

## Instructor assessment drafts

Run `pnpm db:deploy` before starting this version. Migration `20261212000100_assessment_drafts` adds an assessment draft table and a nullable active assessment limit on plans. Existing plans have no configured limit. The tenant and instructor membership form a composite foreign key. Keep both additions if rolling back the app and preserve ownership checks before allowing role changes or removals.

Instructors can open `/workspace/assessments` to create and search their own drafts, update settings, archive them or permanently delete unused active drafts. Creation copies the organization’s duration and shuffle defaults. The API at `/api/v1/assessments` requires the current workspace header and an authenticated instructor. Updates, archival and deletion require the current revision. A stale write returns `STALE_DRAFT`. Archived drafts retain their owner and are read-only. Active drafts block instructor removal and role changes with `ACTIVE_ASSESSMENTS`. Suspension remains available and immediately blocks authoring access. Question editing and publishing are still pending.

Organization management adds plan-gated cohorts, learner rosters, organization defaults, a scoped audit log and private images. Apply committed migrations with `pnpm db:deploy` before running the new API. The migrations add tables and columns; they do not remove existing records. Roll back application code rather than dropping tenant data.

Private PNG/JPEG uploads require the R2 settings and ClamAV host shown in `.env.example`. The local Compose stack includes ClamAV 1.5; allow roughly 4 GB for its signature database. Only the API/worker receive R2 credentials. Keep the bucket private and allow PUT requests from the configured web origin through bucket CORS. A five-minute signed upload reserves 5 MB until processing; validated images consume their encoded size. Failed, abandoned and replaced objects are cleaned by the independently running worker. Downloads require current membership and use sixty-second signed URLs. Each workspace member can manage their own workspace avatar; only administrators can change its logo. Scanner failures keep uploads private and show a retryable failure to the user.

`pnpm test:services` uses isolated PostgreSQL, Redis and ClamAV, including the harmless EICAR scanner test. Asset service tests isolate S3 and scanning at provider boundaries; the separate scanner service test exercises the actual daemon. Never point these tests at production services.

M01 supplies the Next.js web application, Express API, and independent BullMQ worker. The public status page reads API readiness on the server. Development shell previews contain layout examples only.

## Exam files

Install qpdf 11 or newer on the worker and on machines running service tests. Set `QPDF_PATH` to the executable if it is outside PATH. The worker checks document structure and rejects encrypted or interactive PDFs. ClamAV must be healthy for all uploads. A learner must attach each validated file before time expires. Expiry and instructor closure include only attached files. The API signs reads for published question images only while the learner controls the active attempt.

For Playwright, use the isolated worker environment below with `CLAMAV_HOST=127.0.0.1`, `R2_ENDPOINT=http://127.0.0.1:4199`, `R2_BUCKET=exam-test`, `R2_ACCESS_KEY_ID=test` and `R2_SECRET_ACCESS_KEY=test`. Playwright starts a loopback object storage fixture. Keep these test overrides out of the development environment.

## Local setup

Use the Node version in `.node-version`, pnpm from the root `packageManager` field, and Docker Compose v2. From the repository root:

```sh
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
# Set DATABASE_URL in .env to the direct Neon development URL before continuing.
docker compose up --wait -d redis mailpit
pnpm db:deploy
pnpm build
pnpm dev
```

On Windows use `Copy-Item` for the two file copies. Do not overwrite existing environment files. Start Docker Desktop and wait for its engine before running Compose. For subsequent sessions run `docker compose up --wait -d redis mailpit`, `pnpm db:deploy`, then `pnpm dev`. The development task prepares shared contracts and the Prisma client. Start `docker compose up -d clamav` for uploads and wait for scanner readiness.

Use the Proctara Neon **development** branch with TLS for the API, worker and Prisma migrations. Keep the connection string in the ignored root `.env`. Restart dev processes after changing it. For offline database work the example URL targets Compose instead, which also requires starting `docker compose up --wait -d postgres`. Keep service tests on a separate database and Redis as described below.

Visit http://localhost:3000 and use http://localhost:58025 to open local verification/invitation emails. The API exposes `/api/v1/health`, `/api/v1/ready` and `/api/v1/openapi.json` on port 4000. Readiness requires a successful SQL query and Redis PING. Queue workers use a per-environment prefix. Stop local services with `docker compose stop` to retain data.

## Checks and migrations

`pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test` and `pnpm build` run from the root. `pnpm db:generate` regenerates the ignored Prisma client. The first migration establishes migration history without creating domain tables. Use `pnpm --filter @proctara/api db:migrate --name <change>` only against a disposable development database. Review and commit the SQL. Apply reviewed migrations with `pnpm db:deploy`. For this baseline an application rollback needs no database change. Forward-fix later migrations after reviewing their impact.

CI provisions isolated PostgreSQL and Redis, checks a real queue job and runs Playwright against an API connected to those services. To reproduce locally, start a separate Compose project with `PG_HOST_PORT=55433`, `REDIS_HOST_PORT=56380` and `docker compose -p proctara-test up --wait -d`. In your shell set `APP_ENV=test`, `DATABASE_URL` and `REDIS_URL` to those isolated ports using the Compose credentials, plus `WEB_ORIGIN=http://localhost:3000` and `API_ORIGIN=http://127.0.0.1:4100` before building. Run `pnpm db:deploy`, `pnpm build`, `pnpm test:services`, `pnpm exec playwright install chromium` and start `pnpm --filter @proctara/api start:worker` in another terminal using the same test environment. Then run `pnpm test:e2e`. The harness starts two API processes on ports 4100 and 4101 and the built web server on port 3100. Stop the test project with `docker compose -p proctara-test stop`.

## Identity and tenant onboarding

Open `/register` to create an account, verify the email, sign in and create the permanent Free organization. A verified account can create a second organization or accept a matching invitation. The invitation secret travels in the link fragment and is submitted in the request body after sign-in. Resending rotates the secret. The workspace selector changes the server-side session context.

Configure a unique high-entropy `AUTH_SECRET` per environment. API and worker must share it. Pending email payloads are encrypted with a derived key. Drain pending deliveries before rotating the key and plan for session invalidation. Development/test Compose includes Mailpit on loopback port 58025 with SMTP on 51025. Run the worker alongside the API to process mail. For a parallel test Compose project also set distinct `MAILPIT_PORT` and `MAILPIT_WEB_PORT`. Browser identity tests use the Mailpit HTTP API; set `MAILPIT_API_ORIGIN` if using a different port.

The web server forwards `/api/auth/*` and `/api/v1/*` to the Express origin configured by `API_ORIGIN` at build time. Use the public web origin as `WEB_ORIGIN`, serve over HTTPS in hosted environments, and restrict direct API ingress to the trusted proxy. Preserve Origin and Cookie headers; strip client-supplied forwarding headers at ingress. Set `TRUSTED_PROXY_CIDRS` to the comma-separated IP addresses or CIDRs of those proxy peers. By default Express uses the socket peer. The API passes only its resolved client address to Better Auth for rate limiting. Better Auth owns host-only session cookies and CSRF checks. The application requires an exact Origin on mutations. Future Socket.IO handshakes must use this same session and revalidate membership when subscribing or reconnecting.

Hosted mail requires `MAIL_MODE=resend`, a verified `MAIL_FROM`, and a server-side `RESEND_API_KEY`. The worker sends encrypted outbox records using stable provider idempotency keys, retries transient failures with backoff, and removes expired pending deliveries after 24 hours. SMTP is restricted to the local test sink. Never log the mail body, link or token.

Migration `20261204000100_identity` adds provider identity tables, memberships, invitations, platform privileges, plan membership limits, notification preferences, outbox and audit records. Migration `20261204000200_security_notices` records password changes and mandatory account security notices inside the originating transaction. Migration `20261204000300_plan_capabilities` adds an explicit allowlist of configurable plan capabilities. Workspace administrators can review their active member usage and cohort entitlement. The identity migration seeds the permanent Free plan without commercial numeric allocations. A null member limit means unlimited; set a disposable test plan limit to exercise enforcement. Tenant writes serialize against the organization row. Roll back application code while retaining tables and use forward migrations after customer identities are created.

Platform bootstrap is an operator-only command. With specific owner authorization for the target environment, run `pnpm --filter @proctara/api exec node dist/identity/bootstrap.js --grant-first-platform-admin <verified-email>` for an active account already enrolled in 2FA. It records the grant, revokes prior sessions, and refuses additional bootstraps. Platform and enforced administrator access require second-factor proof on the current session. Organization roles never grant platform privileges.

The bootstrap audit record keeps this command closed even if the last operator loses access. Preserve that record during maintenance. Operators sign in again and open `/platform`. Each refresh calls `GET /api/v1/identity/platform`, checks the current grant, verified factor and session, then records a `platform.overview` audit event. Enterprise operations use the same checks.

The overview counts each organization once, including expired terms under Free. Payments count settled subscription payments over the last 30 days and exclude sandbox transactions. Active exam attempts become overdue at their deadline until finalized. Email retries count queued deliveries with multiple attempts. The response contains aggregate counts and a UTC timestamp without customer or exam details.

Use `/platform/organizations` to search by literal name or exact workspace ID. `GET /api/v1/identity/platform/organizations` accepts `q`, `tier`, `state`, `sort` (name or newest) and `page` (starting at 1). Each page contains up to 20 results. Expired terms count as Free even before reconciliation. Filter choices and page are kept in the URL, so use organization identifiers or names only.

`GET /api/v1/identity/platform/organizations/{id}` returns current plan limits, active member counts by role, the same usage totals as workspace billing and the portion of storage used by proctoring evidence. Both reads require current platform privileges and verified session MFA. Audit events record directory access or the organization ID. They omit the query. These views give no access to member lists, contact details, exam content or files.

### Organization suspension and recovery

Filter the directory by `access` (active, suspended or emergency). Review the organization ID, active members and live attempts before changing access. The detail screen shows the five most recent changes. Operators must enter a short reason without personal data or secrets. The API stores the actor, revision, reason, timestamp and impact in the same transaction as the platform audit event.

`POST /api/v1/identity/platform/organizations/{id}/access` requires the reviewed organization ID, revision, member and attempt counts, target access, reason and explicit confirmation. A conflict returns 409 and requires a fresh review. Ordinary suspension is blocked while any attempt is live. Emergency suspension is for security or abuse incidents and requires an additional acknowledgement. It blocks new requests, including exam saves. Already issued private signed URLs remain valid until their short expiry. Saved answers and original deadlines are preserved. Deadline finalization, retention and billing reconciliation continue.

Reactivation restores access for eligible members under current roles and plans. It never extends a deadline, changes a membership or cancels a subscription. Other workspaces and account access remain available. Socket subscriptions are evicted after commit and rechecked on reconnect and periodically if the broker is unavailable.

Apply additive migration `20261231000100_organization_access` before updating API instances and workers. Existing organizations default to active with revision zero. PostgreSQL needs a short table lock to add the columns. Upgrade all instances before enabling operator use. Older versions would ignore suspended access, so keep the schema and forward-fix any issue once access actions have been recorded.

## Member administration (M03 first slice)

Organization admins can open `/workspace/members` to search by name/email, filter by role/status, page through members and inspect membership details. Role changes, suspension, reactivation and removal require confirmation. Removal retains the membership identifier and history, immediately blocks that organization's access, and requires a fresh matching invitation to rejoin. Suspension can be reversed without an invitation. Both reactivation and rejoining enforce active-seat limits. Other organization memberships remain available.

Migration `20261205000100_member_removal` adds nullable `removedAt`, a constraint preventing removed memberships from being active, and a tenant/pagination index. It does not delete or backfill member records. Retain the column on application rollback and forward-fix; deploy the migration before the new API. Assessment ownership does not exist at this milestone: when M04 introduces it, member changes must check active assessment/exam ownership before removal or incompatible role changes. Cohorts, organization settings, private R2 assets and scoped audit views are implemented by the subsequent organization-management migrations.

## Public website

The home page reads `GET /api/v1/identity/public/site` without a session. The sample question runs entirely in the browser. Only effective prices for approved plans appear. Development and test may also show clearly labelled proposals without prices. The privacy and terms pages are product previews pending legal review.

`POST /api/v1/identity/public/inquiries` accepts a contact email, topic and learner band from the configured web origin. Redis limits requests per ten minutes to ten per IP and two per normalized email. A receipt confirms encrypted queueing only. Run the worker and Mailpit for local delivery to `sales@proctara.test`. Use synthetic contact details. Hosted delivery requires an approved Enterprise plan, Resend and `ENTERPRISE_SALES_EMAIL`. Deploy the worker before enabling the endpoint so it can recheck the destination before sending.

## Hosted services

Vercel serves the web app with a server-side API origin. Railway runs the API and worker as separate processes with `pnpm --filter @proctara/api start` and `start:worker`, and supplies Redis. Set the exact HTTPS web origin and distinct database and Redis credentials per environment. Use isolated Neon databases for staging and production and a direct migration connection where required. Cloudflare DNS maps the approved application domains. Private R2 buckets and scoped credentials, Resend sender verification and sandbox delivery, Paystack test keys and signed webhooks, and Sentry DSNs with redaction require configuration during their respective integrations. No hosted resources or live credentials are required for local setup.

### Instructor question authoring

Apply `20261213000100_draft_questions` with `pnpm db:deploy` and regenerate the client with `pnpm db:generate`. Existing drafts start with an empty ordered array. Roll back application code independently and preserve the column for a forward fix.

In Assessments, open Questions on an active draft. Save replaces the ordered set at the current settings revision. Reload after a conflicting edit. The authoring request is limited to 512 KiB. The preview renders bold, italic and inline code as React elements and treats HTML as text. File settings use development ceilings of three files, 5 MiB each, for PDF, PNG and JPEG. These settings do not enable uploads. Question images use the existing private R2 and ClamAV pipeline. Apply `20261214000100_question_images` before starting the updated API and worker. Stop old workers before enabling uploads. Keep the expanded constraint and columns on rollback and pause question uploads until compatible readers and workers are restored.

Attach one PNG or JPEG per prompt, add a description and save after scanning. Unattached reservations expire after an hour. Removing an image from the last referencing question starts another hour before cleanup. The existing private asset worker deletes expired objects. Archived drafts retain attached images. Direct asset deletion is disabled for question images. Learner delivery is separate work.

### Published assessments

Apply `20261214000200_assessment_versions` and regenerate Prisma. Publishing copies a saved revision into an immutable snapshot and pins its validated images. Repeated publication of the same revision returns the existing version. Editing creates a new draft revision. Archive published assessments to retain their history. Publishing does not assign or deliver an exam.

Keep version records, triggers and image pins on rollback. Pause assessment writes and cleanup workers before reverting to code unaware of version retention. Prefer a forward fix. The migration creates an empty table and adds a default-false flag to existing assets.

### Duplicating assessments

Apply `20261214000300_assessment_copies` and regenerate Prisma. Upgrade all private asset workers before enabling duplication. Older workers do not check shared image references before removing objects. On rollback pause cleanup and duplication and keep the new columns and constraints until compatible workers are restored.

Duplicate copies the latest saved revision of an active assessment into an independent, unpublished draft. It consumes an active assessment slot. The instructor can rename the copy before creating it. A copied question receives its own draft-scoped reference to the already validated private image. The original storage object is counted once and retained until its final reference expires. Publication history, deliveries and results remain with the original.

### Private instructor question bank

Apply `20261214000400_question_bank` and regenerate Prisma before deploying the API. The migration adds a membership-scoped table and two plan fields. Existing plans have basic bank access. A null `bankLimit` leaves the active question count uncapped until limits are configured. Set `bankImports` only on eligible plans. Preserve the table and plan fields on rollback.

In Question bank, create questions in any of the five formats. An optional collection name groups questions within the instructor's workspace. Search by prompt, filter by topic, collection, difficulty or type, and preview or archive questions. In the assessment editor, choose From question bank to insert selected questions in order or sample up to 50 from one collection. Save the draft to persist the independent copies. Images are attached in the draft editor after insertion. The bank rejects draft image references.

For eligible plans, download the example CSV from the bank. Use UTF-8 with the exact header, up to 100 data rows and 200 KB. Each question occupies one line. Quote commas, double embedded quotes and use | to separate values. Answer numbers start at 1. Review row errors before confirmation. The server rechecks the entire batch and available capacity in the import transaction.

### Organization assessment oversight

Organization admins can search by assessment title or instructor and filter by status at `/workspace/assessments`. The read-only response excludes question content, answer keys, settings and image references. A published assessment stays listed as published while edits are pending. Its version and question count describe the latest publication.

The Playwright import test uses a disposable plan for its generated organization and restores Free afterward. This fixture requires `APP_ENV=test` and the loopback Compose PostgreSQL database on port 55432. It does not change the shared Free plan or expose a plan-change API. The asset service test uses the Compose ClamAV scanner and an in-memory storage adapter.

### Instructor assignments

Apply `20261215000100_assignment_scheduling` with `pnpm db:deploy` and regenerate the Prisma client before starting the updated API. This adds assignment and recipient tables with tenant-scoped foreign keys. Preserve both tables on rollback and pause assessment archiving on older API builds because they lack the open-assignment guard.

In Assessments, open Version history, select a published version and choose Schedule this version. Dates use the browser timezone and are stored as UTC. A start in the past opens immediately. The deadline must be in the future. Select individual learners, eligible cohorts or the entire eligible organization. The API checks membership again when you confirm and saves the unique learner IDs. Changes to a cohort after confirmation leave the saved list intact.

Use Assignments to review the roster, cancel an upcoming assignment or close an active one. Standard security is the default. Plans with browser proctoring can enable additional controls. Assignment notices are queued on confirmation. Grade release is still pending.

### Individual timing

Apply `20261215000200_recipient_accommodations` before starting the API. The migration adds a nullable latest extension, a unique tenant key on recipients and an append-only history. Schedule the index build during low traffic on large installations. Preserve history on rollback and pause closure and archiving until all readers understand extended deadlines.

Open an assignment and choose Adjust time beside a recipient. Extra minutes increase the allowed duration. A later deadline extends only that learner's window. Changes are additive, stop at scheduled result release and require a current eligible membership. An explicit closure ends every window. The affected learner receives an updated timing notice.

### Schedule and roster changes

Apply `20261215000300_assignment_edits` before the updated API. Stop older API instances before enabling edits because they include removed recipients. Preserve the change log, revision and removal columns on rollback. Pause assignment access until compatible readers are restored.

From an assignment, edit future start and deadline times, add eligible learners or remove a learner before opening. After opening, only additions and deadline extensions are permitted until the regular deadline. Scheduled result release caps the deadline. A later personal deadline and extra minutes are retained, including on reinstatement. Saved changes are audited with the previous schedule and the explicit roster or date change. Reload after a stale edit. Schedule changes notify the current roster. Roster changes notify affected learners.

### Assignment messages

Apply `20261216000100_assignment_messages` and regenerate Prisma before updating the API and worker together. Existing assignments default to reminders off. The migration sends no historical announcements. Keep the table on rollback and pause assignment writes and mail workers until compatible readers are restored.

Choose Off, 15 minutes, 1 hour or 1 day for reminders. The same lead time applies to opening and the learner's deadline. The worker skips past reminders and deadline reminders that would precede opening. Optional notices can be disabled in account settings. Transactional changes still reach eligible learners.

PostgreSQL stores due messages alongside assignment changes. The BullMQ assignment worker reconciles them every five seconds, creating the account notice and encrypted email in one transaction. Updates supersede obsolete pending messages. The email worker checks eligibility again before sending through Mailpit or Resend. Messages already accepted by the provider cannot be recalled. The worker does not send a second announcement for a reminder-only change.

### Learner assessment readiness

In a learner workspace, open My assessments to see available, upcoming and past assignments. The API resolves the current learner's roster membership, effective deadline and extra time, and reads instructions from the assigned version. Removed assignments are inaccessible. Time displays use the browser timezone.

Run checks revalidates access with the API and checks the browser's connection, secure context and file support. Standard security requires no camera or microphone. Checks do not consume attempts. Starting consumes an attempt. Resume from instructions to continue with saved answers while the original timer runs.

### Automatic grading

The assignment worker processes up to 50 due submissions per sweep. PostgreSQL queues one private grade per attempt on finalization. Failed transactions leave the grade due and processing errors defer that row for a minute. The worker reads the published version and saved question and option order. Multiple selections require an exact set. Gap answers use the published case and whitespace settings. Blank responses earn zero. Submitted text and files require instructor review before totals are final.

The pass decision compares unrounded points with the published threshold. A missing threshold produces no pass decision. Percentages round half up to two decimal places for display. Learner receipts distinguish pending grading from completed grading awaiting release. This increment keeps all results private. Instructor marking and release workflows remain separate work.

Apply migration `20261223000200_attempt_grading` before the API and worker. It installs a submission trigger and backfills previously submitted attempts after releasing the trigger lock. Allow for the backfill and queue backlog on large databases. Deploy the updated receipt contract and web client before returning the new status. To roll back, stop the new grading worker and keep the table and trigger so submissions remain queued for a forward fix.

### Plan changes during an exam

Each attempt records the organization's storage limit at admission. An active attempt can reserve answer files and webcam evidence up to the higher of that limit and the current plan limit. Both limits apply to total organization usage. This does not reserve a separate pool per learner. Normal file limits, camera intervals, ownership checks and deadlines still apply. Other uploads and new attempts use the current plan. A change of plan never releases stored bytes by itself.

Apply migration `20261223000100_exam_storage_limit` before updating the API. It adds a nullable column and copies the current plan ceiling to unexpired, unfinished attempts. Original limits cannot be reconstructed for earlier admissions. The value -1 represents unlimited storage, and a missing snapshot uses the current limit. The column addition needs a brief table lock and the backfill updates active rows. Schedule during low traffic. During a rolling update, finish upgrading API instances before changing plans and rerun the migration's guarded UPDATE for any admissions by older instances. Keep the column on rollback and forward-fix the API to preserve protection for active attempts.

### Browser proctoring

Choose Browser proctoring when scheduling and select at least one rule. Learners must acknowledge the rules before starting or resuming. Fullscreen requires a compatible browser. Leaving fullscreen pauses answer entry while the timer continues. Clipboard restrictions apply inside the exam only. Proctara does not collect clipboard content or record audio, video or the screen.

The responsible instructor can see focus and fullscreen reports separately from connection gaps over 45 seconds and resumes from another client within 30 seconds of contact. Signals can be missed or caused by ordinary reloads. They never change grades. Losing plan access prevents new monitored attempts while active attempts continue.

Apply migration `20261219000100_browser_controls` before updating the API. Existing assignments stay Standard. No new environment variables are needed. Forward-fix schema issues to preserve scheduled rules and signal history.

### Reviewing browser signals

In Assignments, open a monitored learner’s Signal timeline. It lists reports across eligible attempts in reverse chronological order. Open timelines and monitoring alerts refresh on live updates and reconnect, with a 30-second fallback. Use Refresh timeline to check immediately. Only the responsible instructor can review signals. Active attempts require monitoring access. Completed history remains available after a plan change.

Choose Review signal, record a private note and mark the event for follow-up, as a technical issue or as no concern. Updating a review preserves earlier decisions in Review history. Reviews do not affect grades or interrupt an exam.

Apply migration `20261219000200_signal_reviews` before the API and web update. It adds a tenant-scoped signal index and review table. No environment changes or backfill are needed. Preserve recorded reviews with a forward fix if required.

### Assignment alerts

Open Monitoring alerts on a browser-proctored assignment to see reports across the roster. Filter by event type or unread status. The unread total covers all accessible reports, including those outside the filter. Mark read acknowledges one report independently of the instructor’s review outcome.

Apply `20261219000300_signal_alerts` before the API and web updates. It adds a nullable read timestamp on each signal. Existing signals start unread. No backfill or environment changes are required. Retain the column if reverting application code.

### Account notifications

The workspace bell shows the signed-in account’s unread count across workspaces. Open it to see the newest messages, filter unread items or page back through history. Marking a message read keeps the first read time and leaves the message in history.

The API sends a content-free Socket.IO update after read actions on the same instance. It checks for changes from workers and other instances every 15 seconds. Clients refresh from authenticated REST on connection and use a 30-second fallback. Account messages are separate from private assignment monitoring alerts. This change reuses the existing Notice table and WebSocket endpoint.

### Camera verification

Run `node e2e/camera-check.ts chrome --physical` from the repository root with the pinned Node version and installed Chrome. Substitute `msedge` for installed Edge. Point the camera at a blank wall, select **Check camera** and allow video. The isolated page uses the application's camera code, encodes one JPEG in memory and checks that the video track ends. No audio, saved images, traces or uploads. Close the window to cancel.

Without `--physical` the check uses a synthetic canvas stream twice to exercise reopening. CI runs this check with Playwright Chromium, Firefox and WebKit. A synthetic pass verifies the camera module only. It does not certify native device permissions, mobile suspension or the complete exam workflow.

### Webcam readiness and browser-only alternatives

Development and test organizations with both browser and webcam proctoring capabilities can select **Webcam-assisted exam** under Browser proctoring. This option is unavailable in staging and production. Admission requires a live video check in the browser, explicit agreement to the current camera policy, browser control confirmation and configured storage. Browser reports are untrusted and cannot prove camera use or misconduct.

Apply `20261220000100_webcam_capture` and regenerate Prisma before updating the API, web and worker. This expands the signal check and adds interval and retention defaults without enabling old attempts. Forward-fix incompatibilities and keep the cleanup worker running.

After admission a visible indicator accompanies a first still after three seconds and subsequent checks at `WEBCAM_INTERVAL_SECONDS` (30–600 seconds, default 60) after each upload cycle. If a reservation is early, the API returns HTTP 429 with `EVIDENCE_INTERVAL` and the remaining seconds in `Retry-After`. The browser discards the frame and checks again after that delay. Retention and interval are pinned at admission. Hidden and offline checks are skipped. Interrupted cameras stop and can be reconnected while the timer and answer saves continue. Submission, exit, deadline and page departure stop the camera. While a submission is unconfirmed the camera stays off, including when the response is lost. Reconnection requires a fresh active attempt response. Access changes and instructor closure are enforced server-side and the device stops on reconciliation. No continuous recording or audio.

On the instructions page, **Check camera** requests video only over HTTPS or localhost. The browser tests a live stream locally and stops the tracks after the check, cancellation, timeout or exit. No frames are uploaded or saved. If access is denied, check site permissions or use another compatible device. Chromium with a simulated camera is covered by automated tests. Physical devices and other browsers still require validation.

Learners can request a browser-only alternative without opening the camera or providing a reason. The assigned instructor decides in the assignment roster before admission. Decisions are final for the assignment in this development workflow. Approval preserves all assigned browser controls for every attempt. Requests and decisions create account notices and audit entries. Pending requests block entry. A declined request leaves the camera requirement in place.

Apply migration `20261219000400_camera_readiness` before updating API and web together. It expands the assignment security constraint and adds a nullable recipient decision with a guard against changes after admission. No backfill or new credentials are required. Preserve recorded decisions and forward-fix incompatibilities. Older applications must not process webcam assignments.

### Private evidence in development and test

To run the live check, use the development `.env` with a direct Neon development connection, the private development R2 bucket and local ClamAV at `127.0.0.1`. Confirm the branch ID and bucket independently in the provider consoles. In PowerShell from the repository root, replace the placeholders below and wait for ClamAV to report healthy.

```powershell
docker compose up -d --wait --no-deps clamav
$env:VERIFY_NEON_BRANCH = "<development branch ID>"
$env:VERIFY_R2_BUCKET = "<private development bucket name>"
pnpm --filter @proctara/api verify:evidence
```

The command checks the branch ID and expected bucket, creates a synthetic exam in a transaction, uploads a generated JPEG and calls the worker’s single-asset reconciliation function directly. It checks access, dimensions and accounting, advances the fixture expiry, verifies deletion and rolls back the transaction. Cleanup also runs on failure. If cleanup fails, use the reported synthetic asset ID to inspect only its `quarantine/` and `validated/` keys. This check bypasses queue scheduling and does not measure elapsed retention or staging capacity.

Migration `20261219000500_private_evidence` links validated images to the same attempt as their timeline event. Apply with `pnpm db:deploy`, regenerate Prisma and update API, worker and web together. The migration validates constraints and builds indexes on existing tables. Schedule for a quiet window on large datasets. Keep the updated cleanup worker running if disabling access. Forward-fix the schema to preserve review history.

Only confirmed webcam attempts enable collection. Neither the local readiness check nor a browser-only alternative uploads images. Tests use simulated Chromium video and loopback storage. Commercial capture and retention policies remain pending.

The active learner session may reserve a private upload once per configured capture interval on an enabled attempt. Reservations count 1 MiB against storage and expire after five minutes. The signed PUT lasts 60 seconds. Submit before the exam deadline. The worker scans JPEG or PNG files with ClamAV and re-encodes them as PNG within 640 × 480 pixels. Storage accounting then uses the validated size. The worker removes the quarantine object during validation and repeats that deletion after the five-minute upload window to clear any replay of the signed PUT. Concurrent workers skip locked answer and evidence rows.

In Signal timeline, the responsible instructor can request an audited view lasting at most 30 seconds. Treat the link as a bearer credential until expiry. Images are excluded from alerts. Set `EVIDENCE_RETENTION_HOURS` to 1–168 hours (development default 24). Retention runs from reservation, with the expiry fixed on submission. Expired images immediately lose access. The worker removes both objects and releases storage, preserving the timeline event, notes and audit history. Failed deletion keeps the reservation or validated bytes charged and the original expiry due for retry. Monitor cleanup failures and worker downtime as they can delay physical deletion.

With isolated test services running, use `pnpm --filter @proctara/api exec vitest run tests/assets.test.ts` to verify quota races, real ClamAV scanning, overlapping workers, replay cleanup, retry after storage errors and expiry accounting. This test uses synthetic images and an in-memory object store. Live development R2 and staging require separate verification.

### Instructor live monitoring

In **Live monitoring**, choose one of your currently open assignments. Live access requires browser proctoring on the organization plan. The assignment list includes extended deadlines. Standard exams show progress without browser or camera signals.

Counts cover the latest attempt for every current recipient across all pages. The connection and review filters overlap the attempt states. A gap of more than 45 seconds since the last contact during an active monitored attempt makes its connection uncertain. Needs review includes an unreviewed signal or a latest review marked for follow-up. An ordinary private still alone does not trigger it. Reading an alert does not resolve a review. No indicator changes a grade.

Expand a learner to check timing, progress and the signal timeline. The timeline includes eligible earlier attempts and preserves the existing instructor-only evidence controls. Socket.IO changes trigger fresh API reads, with a 15-second dashboard refresh and a timestamp for the last observation. Check Assignments for closed exams.

### Workspace dashboard

Open **Dashboard** from the workspace navigation. The schedule shows up to six active and upcoming assignments, prioritizing work in progress and the nearest deadlines. All times use the organization’s time zone. Learners see their personal deadlines, submitted attempt count and up to four recently released scores. Open My assessments to confirm eligibility or resume an attempt.

Staff see up to four recently finalized attempt scores, including grades awaiting release. Instructor results and schedules cover their own assignments. Learner counts reflect active learners throughout the organization. Admins also see membership, invitations, usage and recent audit activity. Notifications remain in the workspace bell. The activity panel refreshes every minute while visible and on demand through `GET /api/v1/identity/organization/activity`.

### Results and analytics

Open **Results & analytics** in the workspace. Admins see the whole organization and can compare instructors. Instructors see their own assignments. Select an assessment version or current cohort in the table to narrow the report. Search only changes the rows shown. The API is `GET /api/v1/identity/organization/performance`.

Both date limits include the full local day in the organization’s time zone. Reports use assignment start dates, exclude future and cancelled assignments, and include closed ones. Each eligible, active, verified learner counts once per assignment. Current cohorts can overlap, so adding their rows can double-count learners. Organization totals also include learners outside cohorts.

Participation counts starts and completion counts submissions against that eligible population. Each learner’s highest finalized score per assignment contributes one percentage to the average and distribution. Pass rate includes only finalized scores with a pass threshold. A dash means there is no qualifying data. Attempt totals and pending grading include retakes. When live monitoring is available, flagged attempts count each attempt with a non-snapshot signal once. A flag alone cannot establish misconduct.

#### Question outcomes

Select an assessment version to see its questions in published order. Choose **Question outcomes** under **Compare by** to return to them while that version is selected. Date and cohort filters still apply. The API accepts `group=question` with a required `versionId`. Search by question number (for example, `Q2`) or, for the owning instructor, by prompt. Admins receive question numbers, types and aggregates. Neither role receives individual responses, answer keys, files or grading notes from this report.

Each question uses the same highest finalized attempts as the summary, including any mark corrections. A tie uses the earliest attempt. Pending grades do not contribute to counts or averages. Missing responses, whitespace-only text, empty selections and missing file uploads count as omitted. Answered and omitted describe response presence. Full, partial and zero describe the awarded marks independently. Average is the mean percentage of the question maximum across all selected attempts, including omissions. A dash indicates no finalized scores.

### Billing and subscriptions

Organization admins can open **Billing** in the workspace or call `GET /api/v1/identity/organization/billing` with the active workspace header. A repeatable-read snapshot returns current terms, the latest ten subscription records, comparison plans and current usage. Counts follow the admission rules for active members across all roles, unarchived assessments, bank questions, active cohorts and reserved or used original storage bytes. A null limit on an assigned plan means no configured cap. A proposal has no limit configuration to display. Cohort access still requires its capability.

#### Manual Enterprise provisioning

Only a Platform Admin with an MFA-verified session can review or confirm manual Enterprise terms. Use `GET /api/v1/identity/platform/organizations/{id}/enterprise` with the workspace UUID. Check the name, current access, proposed destination capabilities and all limits. A null destination means no transition is available. This API never publishes a plan.

After reviewing the agreement, POST the returned object with `confirm: true` to the same path, with the trusted web Origin. A Free workspace can move to published Enterprise. A manually managed Enterprise workspace can return to Free. Changes take effect immediately. They never replace a trial or recurring contract, collect a payment, create a receipt or schedule renewal. Existing exam continuity rules apply.

The response shows the resulting review. After a lost response or HTTP 409, read the workspace again before taking further action. Each completed change and its audit event commit together. The audit target is the subscription history revision. No new database migration or configuration is needed.

#### Workspace-specific Enterprise limits

Use `POST /api/v1/identity/platform/organizations/{id}/enterprise/limits` with the same operator session and Origin. Send the full GET result as `review`, `confirm: true` and an explicit `limits` object. Supply all six fields. Omitted fields are rejected and `null` means uncapped.

| Field                                                       | Value                                                                 |
| ----------------------------------------------------------- | --------------------------------------------------------------------- |
| `members`                                                   | Positive 32-bit integer                                               |
| `assessments`, `questions`, `cohorts`, `concurrentAttempts` | Nonnegative 32-bit integers                                           |
| `storage`                                                   | Decimal byte count as a string, from zero through 9223372036854775807 |

For Free, the command assigns the negotiated limits directly with the published Enterprise features. For manual Enterprise or its private revision, it preserves current features and replaces only the limits. Billing shows a private plan as Custom. To end it, use the original Enterprise endpoint after reviewing the return to Free. Stale reviews and unchanged amendments return 409. No plan identifiers, prices or capabilities are accepted as overrides.

Apply `20261230000100_enterprise_limits` with `pnpm db:deploy` before updating the API and regenerate Prisma Client. The migration adds a nullable owner reference, index and triggers. Schedule for locks on Plan and Organization. Existing rows remain shared. Each private revision is immutable and linked to its workspace. On application rollback keep the schema and assigned revisions, pause operator changes and forward-fix the API before amending or ending private terms.

#### Platform settings

At `/platform/settings`, verified platform operators can change the initial exam duration (1–1,440 minutes), attempts per learner (1–20) and question and option shuffling for newly registered organizations. The first revision matches the previous behavior of 60 minutes, one attempt and shuffling off. Existing organizations keep their settings, including when a registration is retried. Organization admins can change their own defaults later.

`GET /api/v1/identity/platform/settings` returns the current revision and up to four previous revisions. Review the changes and confirm with `POST /api/v1/identity/platform/settings/revisions` using the reviewed `revision`, a strict `defaults` object and `confirm: true`. A stale or unchanged submission returns 409. Reload and review the current revision before trying again. Reads and successful changes are logged with their revision. The settings screen cannot change billing, credentials, access controls or release policy.

Apply `20270102000100_platform_defaults` before deploying the API. It creates and seeds a new revision table without rewriting tenant records. Keep the table on rollback. Older API versions use their built-in defaults for new registrations, so pause registrations if those differ during rollback.

#### Platform audit logs

Go to `/platform/audit` or choose **Platform audit logs** from an organization profile. Filter by organization name or ID, activity group or action, and inclusive UTC days. Expand an event for its full ID and operator ID, then choose **Filter by this operator** to narrow the current results. The list shows recorded actions and lookup outcomes. It cannot report attempts that never committed an audit event.

`GET /api/v1/identity/platform/audit` requires a verified platform operator with two-factor authentication. It accepts `q`, `activity`, `operator`, `from`, `to` and `before`. Use the response's `next` ID as `before` with the same filters for up to 20 older events. Entries sort by timestamp and ID descending. New visits create a separate audit event after the read. Search terms stay out of that event.

The allowlist includes bootstrap, suspensions and reactivations, catalog changes, Enterprise reviews and overrides, support outcomes and administrative reads. Only the specific Enterprise actions can come from organization-scoped history. Names shown reflect current organization names. Operator identifiers, approved plan or payment list labels and revision numbers provide context without exposing personal contact details, raw targets, session identifiers, reasons or exam content.

Migration `20270101000100_platform_audit_index` builds the action, timestamp and ID index concurrently. Keep it outside a transaction. It adds no columns and requires no backfill. An application rollback can leave the index in place. If the build is interrupted, inspect the index validity and migration status before arranging a repair.

#### Platform support

Open `/platform/support`, find the reporting organization by name or ID and select **Investigate**. You can also start from an organization profile. Use the record form for individual IDs. The directory search goes into the URL.

- `GET /api/v1/identity/platform/organizations/:id/support` reads one consistent snapshot of workspace access, pending invitations, exam processing, report exports, subscription expiry, notice batches and settled payments. Due work can include work already claimed by a worker. Refresh to check progress. A queued receipt does not establish delivery. Only development and test include sandbox reconciliation counts and the earliest scheduled check.
- `POST /api/v1/identity/platform/organizations/:id/support/lookups` accepts `kind` (`attempt`, `export` or `receipt`) and `reference` (the complete UUID) in the body. It returns processing status and relevant timestamps. A missing ID, a record from another organization and an expired export all return the same empty result.

Both routes require an active platform operator with verified two-factor access and return non-cacheable responses. Every successful read records the operator, workspace and action, including the lookup type and whether a record matched. Submitted record references stay out of the URL and audit trail. Support does not expose learner identities, answers, grades, evidence, download links or provider credentials. It cannot impersonate a member, retry work, contact a payment provider or edit a workspace.

#### Platform usage reports

Open **Usage** with a verified Platform Admin account. Filter by organization and current plan. Choose the last 7, 30 or 90 UTC dates including today. Select a chart metric or open **Daily figures** to read the counts. Each attempt contributes one start, including retakes. Monitored starts include browser and webcam exams. Webcam counts attempts admitted with evidence enabled, including those with no image retained. An approved browser-only alternative counts as monitored. A start alone says nothing about conduct.

**Current usage** covers every matching workspace, including suspended organizations. Roles count active memberships. Assessments, bank questions and cohorts exclude archived records. Live attempts have no finish time and a future deadline. Storage follows Billing and counts original asset bytes once, including the proctoring subset. The period changes the activity figures only. Plan filters use current effective terms, including Free after expiry. They do not reconstruct historical subscriptions.

Expand an organization to inspect its six quotas or choose **View activity** for its own trend. A zero limit allows no further usage. Unlimited resources have no numerical cap. Use **Organization details** to review subscription history or access.

`GET /api/v1/identity/platform/usage` accepts `q` (literal name fragment or exact organization UUID), `tier`, `days` (default 30), `sort` (starts by default, storage, learners or name) and `page` (20 organizations per page). Reads require current privileges and a verified second factor. The audit records the operator and a matched exact ID or a generic report target. Keep personal data out of URL filters.

Apply `20261231000300_usage_start_index` via `pnpm db:deploy` outside an enclosing transaction. The concurrent index on exam start time needs no backfill. An earlier API can keep the index on rollback. If interrupted, check index validity before resolving the migration. Remove only a confirmed invalid index concurrently before retrying.

#### Platform plan management

A Platform Admin with a verified second factor can open **Plans**, select a shared tier and choose **Edit plan**. Review the affected workspaces, active exams and proposed changes, enter a reason and confirm the revision. Keep customer details and credentials out of the reason. Changes to available features and limits apply to new activity immediately. They preserve existing records, exams in progress and private Enterprise terms. Webcam evidence requires browser monitoring.

Only unpublished Starter and Professional proposals accept new monthly or annual NGN prices. Enter up to two decimal places. Saving appends a price record. It leaves the proposal unpublished and existing subscriptions on their agreed prices. The editor cannot change a published price, contact Paystack or initiate a charge.

`GET /api/v1/identity/platform/plans` takes optional `tier` and `page` parameters, defaulting to Free and page 1. It returns the shared tiers, the five latest changes for the selected tier and ten price records per page. `POST /api/v1/identity/platform/plans/{tier}/revisions` requires the original review, replacement terms, an optional price in kobo (send `null` to keep prices), a reason and explicit confirmation. A changed review or unchanged proposal returns 409. Reload and check the current terms before retrying. Reads are audited. Each edit, its append-only history and its audit event commit together.

Run `pnpm db:generate` for the new client and apply `20261231000200_catalog_revisions` with `pnpm db:deploy` before serving the new API and web app. Allow for brief locks on Plan and PlanPrice during foreign key creation. Existing rows require no backfill. For an application rollback, pause edits, retain the schema and history and forward-fix before resuming changes.

#### Platform subscriptions and payments

Operators with a verified second factor can open **Subscriptions** to search organizations, filter by plan, subscription state or access, and sort by nearest term end or name. Open a workspace name for history and Enterprise controls, or **Payments** for its settled transactions. Terms without an end date appear last when sorting by deadline. The price comes from the workspace’s recorded price revision.

**Payments** lists settled records by payment date. Search by organization name, organization ID, transaction ID or receipt ID. Expand **Payment details** to verify references and the coverage period. Development and test environments also offer separate test checkout and invoice lists. Search either by checkout reference, or search invoices by their Proctara invoice ID. Checkout results use creation time and invoices use period start. A scheduled check indicates when reconciliation is due. It never confirms payment. These views cannot initiate a charge, retry a transaction or change access.

`GET /api/v1/identity/platform/subscriptions` accepts `q`, `tier`, `state`, `access`, `sort` (ending or name) and `page`. `GET /api/v1/identity/platform/payments` accepts `q`, `source` (settled by default, checkouts or invoices), a matching `state` and `page`. Both return up to 20 rows and audit the read without copying the search text. Staging and production reject sandbox sources. Filters appear in the URL, so use only organization names and the displayed identifiers. Keep credentials and payment card information out of search.

#### Reviewing an organization’s subscription

In the platform console, open **Organizations**, select the workspace and follow **Subscription and history**. Check the workspace ID, access status, current usage and plan before making a change. Operators with verified two-factor sessions can assign a published Enterprise plan to an eligible Free workspace, agree private limits, or return a manual agreement to Free. Trials and paid subscriptions cannot be replaced here. The shared Enterprise proposal remains unavailable until published.

For custom limits, enter whole numbers or `Unlimited`, then compare all six limits and included features before confirming. The comparison warns about usage above the new limits. A confirmed change applies immediately and preserves existing records and active exams. It does not collect payment or lift a suspension. Reload and review again after a stale decision or uncertain response.

`GET /api/v1/identity/platform/organizations/{id}/subscriptions` records operator access. It returns the effective plan, usage, any available Enterprise review and up to ten changes in descending revision order. Pass `next` as `before` for older changes in the same organization. A term can expire before the worker records its transition to Free. Historical prices follow their original price revisions. Only immutable private agreements show historical limits because the shared catalog can change.

#### Payment history and receipts

In **Billing → Payment history**, workspace administrators can page through settled subscription payments and download a PDF for each one, including after a downgrade. Test payments remain separate. The amount, currency, interval and coverage dates come from the immutable paid period and its price revision. The receipt shows the workspace name captured at payment when available. Older records without a name snapshot omit it.

Use `GET /api/v1/identity/organization/payments` with the active workspace header. Pass the returned `next` UUID as `after` for the next ten payments, ordered by payment time and receipt ID descending. `GET /api/v1/identity/organization/payments/{id}/receipt` rechecks membership, administrator access and MFA, audits authorized access and returns an uncached PDF attachment. Both routes use opaque receipt IDs and keep provider transaction identifiers private.

Deploy `20261229000400_payment_receipts` with `pnpm db:deploy` and regenerate Prisma before updating the API. The migration adds a UUID default, a nullable name snapshot and two indexes. A populated payment table requires a rewrite and an exclusive lock while PostgreSQL assigns the IDs. Schedule accordingly. Retain the columns and IDs on application rollback and use a forward fix for schema corrections. No historical workspace names are inferred.

Free is permanent and needs no card. Starter, Professional and Enterprise are proposals visible only in development and test. The database prevents assigning them. Commercial prices, renewals and live checkout remain disabled. A published Professional plan can support the optional trial described below. Monthly and annual comparisons use the latest effective price revision per interval when published. Store exact amounts in minor units with their currency and precision. Each current contract references its own immutable price for its assigned plan.

Apply `20261226000200_billing_catalog` with `pnpm db:deploy` before updating the API. The transaction adds catalog metadata, inserts three proposed plans and records one baseline per existing organization. Allow a migration window for organization and plan table locks. The baseline records the observed plan without inferring any prior start date or payment. New organizations and changes to plan, subscription state, price or period end append a subscription record in the same transaction. Existing non-catalog assignments remain manual. An expired contract uses Free. No existing plan assignments or quotas change. Roll back the application first and preserve the append-only records for a forward fix.

#### Optional Professional trial

An organization admin can choose **Review trial** in Billing, then confirm **Start 14-day trial**. The offer requires a published Professional plan and a complete record of continuous Free access since workspace creation. A historical baseline alone cannot prove eligibility. Proposed plans stay unavailable for activation. Isolated test fixtures temporarily publish Professional without a price and restore the catalog afterward.

`GET /api/v1/identity/organization/billing` includes a nullable `trialOffer`. Send its tier and duration with `confirm: true` to `POST /api/v1/identity/organization/trials` using the active workspace header. The server serializes activation and returns the UTC deadline. Repeating the request during the trial keeps the same deadline. The trial starts immediately, lasts 14 full days and returns to Free without a card, payment or automatic renewal. Existing exams can finish. New admissions follow the effective plan even when the worker is offline.

Apply `20261229000100_subscription_notices` with `pnpm db:deploy`. It adds nullable workspace and change references, tenant-bound foreign keys and unique indexes. Schedule time for index creation and constraint checks. Existing generic account messages have no reliable workspace identifier and stay unchanged. Pause subscription dispatch during rollout, upgrade all API readers and workers together, then enable the web changes. Older readers cannot scope new notices. For rollback, disable new trial starts, keep the updated notice readers, expiry and mail workers and preserve the schema and immutable history for a forward fix.

#### Enterprise sales inquiries

An organization admin can choose **Contact sales** in Billing and review the verified account email before confirming. Only that email is shared with the sales inbox. The message excludes the workspace name, roster, usage and exam data. No plan, quota or payment changes. Other admins see the workspace request status without the requester's email.

In development and test, set `MAIL_MODE=mailpit` and run the API and worker. **Queue preview** routes only to `sales@proctara.test` in local Mailpit. In a hosted environment this contact option requires a published Enterprise plan, Resend and the same approved `ENTERPRISE_SALES_EMAIL` on the API and worker. An unset inbox disables hosted inquiries. Never use a personal mailbox by default.

`POST /api/v1/identity/organization/enterprise-inquiries` requires the active workspace header, explicit consent, the email and preview mode displayed by Billing, and a UUID request key. Reuse the key after an ambiguous response. Only one request may be pending per workspace. After transport acceptance a workspace can submit again 24 hours after the original request. Failed requests can be retried with a new key. Acceptance confirms the transport took the message, without guaranteeing inbox delivery. The worker suppresses stale or unauthorized requests. The encrypted message expires after 24 hours.

Apply `20261228000100_enterprise_inquiries` with `pnpm db:deploy`. It adds an inquiry table, indexes and foreign keys to membership and pending mail. No existing rows change. Allow for brief foreign key locks. Upgrade workers before enabling the API and web changes. For rollback, stop new inquiries and drain pending inquiries with the new worker before reverting workers. Keep the additive schema and audit history for a forward fix.

#### Access deadlines and exam capacity

Deploy `20261227000100_subscription_admission` before upgrading the API and worker. This adds nullable per-plan capacity, an expiry notification queue and indexes for deadlines and active attempts. Index creation can briefly block writes on large tables. Schedule a migration window. For rollback, pause the new worker, keep the additive schema and history and forward-fix enforcement before reopening timed plans.

A non-null `periodEnd` is the last boundary for a recorded trial, active term, past-due grace period or scheduled cancellation. At that UTC instant new requests use Free unless a later term has been recorded. Untimed manual arrangements and permanent Free remain unchanged. No trial length, renewal or grace period is inferred. The worker reconciles elapsed terms every 30 seconds, appending history, an audit entry and a durable notification for current admins. The mail worker revalidates membership and the expiry before delivery. Billing identifies up to five affected proctored assignment windows without exposing learner details or question content.

#### Paid period reconciliation

Apply `20261229000300_subscription_payments` with `pnpm db:deploy` and regenerate Prisma before starting the updated worker. The new table links a unique provider transaction to one immutable change in the same workspace. It adds no grants or backfill. Keep the table during an application rollback. Use a forward migration for corrections and drain pending past-due messages with a compatible worker before rolling back.

The internal settlement service accepts decisions only after provider verification and server-side matching to an authorized contract. No public route, browser callback or test checkout calls it. Live collection remains disabled. The isolated service tests supply synthetic decisions and use the existing organization, admission, billing history and notification code.

Each decision identifies the workspace and original subscription change. A renewal keeps its contracted price. A replacement requires a stopped renewal and starts at the paid boundary. A verified failure after that boundary permits access until 72 hours after the original paid end, even if expiry ran first. Replays cannot restart grace. Payment recovery supersedes pending failure notices. No automatic prorated debit or credit is calculated.

`Plan.concurrentAttemptLimit` is an optional simultaneous limit shared across the organization. Existing plans have no cap by default. A place is in use until submission, finalization or deadline, whichever happens first. A retry of an existing attempt uses the same place. Reducing the cap or losing a plan only restricts new admissions. Admitted exams keep their security configuration and storage allowance.

#### Test payments

Apply `20261226000300_paystack_test_checkouts` via `pnpm db:deploy` on the development branch before enabling the worker. It adds two tables and a unique index on the plan catalog. Allow for a brief catalog lock. Leave the ledger in place when rolling back the application and forward-fix schema issues.

1. Keep the integration off by omitting the optional settings. To test in development, set `PAYSTACK_TEST_SECRET_KEY` in the ignored root `.env` with a [Paystack test key](https://paystack.com/docs/api/authentication/). Restart the API and worker with the same settings. Hosted environments reject test credentials.
2. The default one-time fixture is NGN 100.00 for either interval and both eligible test tiers. Configure `PAYSTACK_TEST_AMOUNT_KOBO` from 5000 to 1000000 to change it. No commercial price is inferred. One-time payments never create subscriptions or change access.
3. For [webhook delivery](https://paystack.com/docs/payments/webhooks/), configure the test endpoint at `POST /api/v1/webhooks/paystack` on an authorized externally reachable development URL. Set `PAYSTACK_TEST_WEBHOOK_SECRET` for timestamped Paystack-Signature verification. Only legacy endpoints without this setting use X-Paystack-Signature with the test API key. The receiver requires the original uncompressed JSON bytes. Localhost alone cannot receive external deliveries.
4. As an organization admin, open **Billing**, choose a test tier and interval, select **Start test payment**, then **Open Paystack**. Use only [test payment details](https://paystack.com/docs/payments/test-payments/). The link is available to its requester for 30 minutes. Already opened links are subject to provider expiry. Use **Check status** to request another server lookup.

The worker [initializes a transaction](https://paystack.com/docs/api/transaction/) once per request key with a synthetic email and opaque binding. It checks [verification results](https://paystack.com/docs/payments/verify-payments/) against the stored reference, test domain, transaction ID, amount, currency, email, binding, tier and interval. Redirects carry no authority. Signed charge successes request another lookup. Pending and uncertain outcomes retry with backoff for up to a day. Review mismatches against the provider dashboard. Payment history shows up to ten tests with open recurring tests first. No raw events or card information are retained.

#### Recurring tests

Apply `20261227000200_sandbox_renewals` with `pnpm db:deploy` before updating the development API and worker. It adds a tenant-bound renewal table and a unique index on the checkout table. Allow for a brief write lock during index creation. To roll back, stop any active test renewals first and retain the ledger for a forward fix. Removing configuration alone does not stop a Paystack subscription.

To enable the optional checkbox, set `PAYSTACK_TEST_PLANS` as shown in `.env.example`. Supply four distinct [test plan codes](https://paystack.com/docs/api/plan/) for Starter and Professional at monthly and annual intervals. Each plan must be named `Proctara sandbox <tier> <cadence> NGN 100 v1` using the lowercase tier and `monthly` or `annual`. Use Paystack intervals `monthly` and `annually`, NGN 10000 kobo, an invoice limit of three, and both invoice and SMS sending disabled. Restart the API and worker. The worker validates the provider plan before requesting a card checkout. Leave the mapping unset for one-time tests at other amounts.

Select **Simulate recurring payments** before starting a test. Only one new recurring test can be in progress per organization. After a confirmed payment, Proctara looks up the [subscription](https://paystack.com/docs/payments/subscriptions/) by the verified synthetic customer and matches the plan, price, interval and currency. Signed invoice and subscription notifications for matched subscriptions trigger independent checks. The worker also polls open subscriptions hourly.

If a signed `subscription.create` arrives before the subscription is linked, Proctara matches the checkout-specific test email and plan details. A match schedules verification of the original payment or, if its customer is already verified, another subscription lookup. Repeated deliveries schedule only one check. The webhook cannot confirm a payment, attach a subscription or grant access.

For active subscriptions, including those [requiring payment attention](https://paystack.com/docs/payments/subscriptions/), the worker also schedules a read at Paystack’s next payment time if it falls before the hourly check. If Paystack still shows that time as overdue, the worker can check again after 1, 2, 4 and 8 minutes within the first hour. These are status checks only. A scheduled date cannot generate a charge, receipt or renewal notice.

A signed `invoice.payment_failed` prompts a provider lookup. The worker waits for the matching invoice before notifying administrators. A failed invoice cannot issue a receipt even if the provider includes a transaction ID and a paid flag.

The webhook receiver retries its database transaction once for recognized transient failures. A second transient failure returns HTTP 503. Unexpected persistence errors return HTTP 500 without a local retry. Use the event type, reason and attempt in the API logs to diagnose the failure. After storage recovers, check the [Paystack delivery history](https://paystack.com/docs/payments/webhooks/) and redeliver only the affected test events if needed. Redelivery cannot initiate a charge or duplicate a recorded event.

Choose **Stop renewal** and **Confirm stop** to request cancellation. The worker checks admin access again, uses a transient provider token and [reads the subscription back](https://paystack.com/docs/api/subscription/). Wait for **Renewal stopped**, **Subscription cancelled** or **Subscription complete**. After a timeout the worker reads back the state before allowing a new stop request. If the subscription still shows active after two minutes, check its status before retrying. No test changes organization access.

Stopping renewal preserves the verified paid period. If a confirmed subscription has no verified invoice dates, use **Check status** and review the invoice history. A recurring checkout is checked again at initialization and when opening the link. One-time tests remain available.

#### Schedule a sandbox plan change

Apply `20261229000200_scheduled_test_subscriptions` with Prisma before updating the API and worker. The migration adds three nullable columns, two indexes and a same-workspace foreign key on the sandbox ledger. Index creation can briefly block writes. Pause old checkout workers before accepting scheduled changes. On rollback, keep the migration and keep older workers paused until all outstanding changes have been reconciled. Older workers cannot distinguish a scheduled subscription from a new checkout.

After **Renewal stopped**, choose **Change plan** on a verified paid subscription with more than two minutes left. Select a new test tier or interval, review the UTC date and confirm. The original payment remains intact. No proration applies. The new test subscription uses the same synthetic customer and reusable test card for up to three invoices. **Stop renewal** on the new subscription can stop it before the first test payment.

The existing test checkout POST accepts `recurring: true` with an optional `replacement` containing the stopped `checkoutId` and the exact `startsAt` returned as the prior paid period end. Use a fresh request key per change and reuse it on retries. The API checks the workspace, current term and target selection. The worker checks the requesting session, paid invoice, stopped subscription and configured target plan before sending a single [Paystack subscription request](https://paystack.com/docs/api/subscription/) with a future `start_date`. No reusable authorization is stored.

**Scheduled** means the provider confirmed the subscription and date. Payment still requires a verified invoice. After an uncertain submission, automatic retries and **Check status** only read provider records. If status remains **Needs review**, reconcile the test customer in Paystack before taking further action. Ambiguous matches block further recurring requests. No test changes commercial access.

After the short retries, the worker checks again 1, 5 and 15 minutes after the scheduled switch. Once Paystack advances the next payment date, recovery requires a single matching subscription created during the request window and one independently verified first payment for that customer and plan. Missing or conflicting evidence leaves the request in review. Recovery never initiates another debit.

The first invoice normally starts at the agreed UTC boundary. [Paystack documents month-end adjustments for monthly subscriptions](https://paystack.com/docs/payments/subscriptions/). We also observed an annual test debit scheduled for December 29 with an invoice dated December 28. For switches on the 29th through 31st, an earlier invoice must start on the 28th at the same UTC minute, end one second before the next monthly or annual boundary on the 28th, and identify the same customer and subscription. Receipts retain the provider dates. Simulated coverage starts no earlier than both the agreed switch and the verified payment.

The test checkout list includes the server time (`asOf`), the workspace-wide `recurringBlocked` flag and the simulated `renewal.period` when available. Billing shows UTC deadlines. A failed renewal must match the period immediately after a verified payment. The three-day grace period starts when paid coverage ends, even if verification arrives late. Repeated signals cannot extend it. Sandbox dates never activate a paid workspace plan.

#### Subscription invoices and test receipts

Apply `20261227000300_sandbox_invoices` before updating the development API and worker. It creates a tenant-scoped ledger and schedules a read for previously linked subscriptions that have no next check. The update can briefly lock those test renewal rows. Keep the invoice ledger on application rollback and forward-fix schema issues.

In **Billing → Test payments → Subscription invoices**, administrators can page through recurring test invoices, including the first invoice and later periods. Dates use UTC. The worker reads [subscription history](https://paystack.com/docs/api/subscription/) and independently checks each linked [transaction](https://paystack.com/docs/api/transaction/) against the sandbox, customer, plan, amount and currency. Each provider invoice belongs to one checkout. A transaction can confirm only one invoice. Stored provider links allow rechecks when an older history entry omits its transaction ID. A payment without a verifiable link remains unverified. No row is matched by amount or date alone.

Signed [invoice events and successful renewal charges](https://paystack.com/docs/payments/subscriptions/) prompt a fresh provider read, even after cancellation or completion. A new charge reference must match the linked test customer, checkout-specific email, plan, amount and currency. The worker verifies invoices and their transactions independently before issuing a receipt or confirmation. A late invoice cannot restart a closed subscription.

When a signed event arrives before the provider read API catches up, the worker schedules up to four follow-up checks at increasing intervals. Replaying the same event does not reset this window. Open subscriptions retain scheduled checks. For a late correction, use **Check status** even on a completed or cancelled checkout, then **Refresh invoices**. These are read-only provider requests. A provider outage can delay verification.

Select **Receipt** on a verified payment to download a plain-text simulation receipt. The API rechecks workspace, admin permissions and paid status, then audits the request. Reversed payments cannot issue new receipts. These files have no tax or commercial value. No test invoice changes workspace access.

#### Test renewal notifications

Apply `20261227000400_invoice_notices` on the development database before updating the API and worker. The additive migration creates the dispatch table, indexes the invoice identity and adds optional references to the existing notice table. Allow for brief locks on both tables. Roll back the application with the dispatch ledger intact. Drain or pause billing mail before a worker rollback so older code cannot process messages without the billing authorization check. No existing invoices are re-announced.

When a matched Paystack test invoice enters a new state, the worker queues a notification for current, verified workspace administrators. A future pending period can prompt a reminder while renewal is active. A failed payment prompts an invoice review. A verified renewal payment confirms the receipt is available. The initial checkout does not count as a renewal. All three are transactional sandbox messages, independent of optional notification preferences. No test event changes access or grace periods.

View the notices in **Account → Notifications** while the workspace is active. **View billing** opens Billing. The list, unread count, live updates and mark-read endpoint share the same workspace and role checks. Clients with an active workspace must send `X-Proctara-Workspace` on the notification endpoints. Account-only notifications remain available when the user has no workspace.

The worker commits the in-app notice and encrypted email together in pages of 25. Before delivery it rechecks membership, address and invoice state. A stopped reminder, resolved payment problem or reversed receipt becomes ineligible. Keep `MAIL_MODE=mailpit` for local tests and inspect the local inbox. Use only synthetic addresses and an isolated database for delivery checks.

### Private exports

On plans with `reportExports`, open **Export report** under Results & analytics or the admin Audit log. Choose CSV, Excel or PDF, then **Create report**. Download from the same session within one hour of requesting the report. Learners can still download a released individual result as text on any plan.

Each file uses the applied filters across all pages at generation time. Search limits comparison rows while the overall metrics retain the dashboard population. Audit timestamps use UTC. CSV includes report details before the table and escapes formula prefixes. Excel keeps the table and report notes on separate sheets and stores text as strings. Reports over 5,000 rows (500 for PDF) or 2 MiB of serialized report data fail with a prompt to narrow the filters. The list shows the ten most recent requests for each view. Up to three jobs may be pending per member.

The API exposes `GET /api/v1/identity/organization/exports?source=performance` (or `audit`), POST to the collection with a UUID request key and filtered input, and POST to `/api/v1/identity/organization/exports/{id}/download`. Access depends on the original verified session, workspace, role, current permissions and plan. An administrator or instructor can have three queued or processing reports across all sessions in a workspace. Retrying the same unconfirmed request in the open panel reuses its key. A confirmed request, a different format or a different filter selection starts a new request. The server checks current access after waiting for a slot, before publishing the result and before signing a download. A signed attachment grant lasts at most 60 seconds and can remain valid until it expires. Audit events record requests, readiness and download grants. A grant does not prove that a transfer completed.

Apply additive migration `20261226000100_report_exports` with `pnpm db:deploy` before updating API and worker. No backfill is needed. Run the independent worker with Redis and the existing private storage configuration. BullMQ wakes it every five seconds to claim due PostgreSQL rows, retry transient errors (three attempts total) and delete expired files under `reports/`. Monitor report generation, reconciliation and cleanup errors. For rollback, pause new requests and allow cleanup to drain before reverting the worker. Retain the table and forward-fix remaining jobs. Excel uses write-excel-file. PDFKit embeds DejaVu Sans for consistent output without system fonts.
