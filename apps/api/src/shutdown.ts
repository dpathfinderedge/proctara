import { logger } from "./logger.js";
export function onShutdown(close: () => Promise<void>) {
  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    const timeout = setTimeout(() => process.exit(1), 15000);
    timeout.unref();
    try {
      await close();
    } catch {
      logger.error("Shutdown failed");
      process.exitCode = 1;
    } finally {
      clearTimeout(timeout);
    }
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
