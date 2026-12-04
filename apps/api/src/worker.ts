import { readEnvironment } from "./config.js";
import { startWorker } from "./queue.js";
import { logger } from "./logger.js";
import { onShutdown } from "./shutdown.js";
const worker = startWorker(readEnvironment());
onShutdown(() => worker.close());
await worker.waitUntilReady();
logger.info("Operations worker ready");
