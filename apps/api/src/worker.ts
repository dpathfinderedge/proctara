import { startSubscriptionWorker } from "./billing/subscriptions.js";
import { startCheckoutWorker } from "./billing/reconcile.js";
import { readEnvironment } from "./config.js";
import { startAssignmentWorker } from "./assignments/worker.js";
import { startWorker } from "./queue.js";
import { logger } from "./logger.js";
import { onShutdown } from "./shutdown.js";
import { startMailWorker } from "./identity/mail.js";
import { services } from "./services.js";
import { startAssetWorker } from "./files/worker.js";
import { startReportWorker } from "./reports/worker.js";
const env = readEnvironment();
const dependencies = services(env);
const worker = startWorker(env);
const closeAssignments = await startAssignmentWorker(dependencies.db, env);
const closeMail = await startMailWorker(dependencies.db, env);
const closeAssets = await startAssetWorker(dependencies.db, env);
const closeReports = await startReportWorker(dependencies.db, env);
const closeCheckouts = await startCheckoutWorker(dependencies.db, env);
const closeSubscriptions = await startSubscriptionWorker(dependencies.db, env);
onShutdown(async () => {
  await Promise.all([
    worker.close(),
    closeAssignments(),
    closeMail(),
    closeAssets(),
    closeReports(),
    closeCheckouts(),
    closeSubscriptions(),
  ]);
  await dependencies.close();
});
await worker.waitUntilReady();
logger.info("Operations worker ready");
