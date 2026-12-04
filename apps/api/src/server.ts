import { createApp } from "./app.js";
import { readEnvironment } from "./config.js";
import { services } from "./services.js";
import { logger } from "./logger.js";
import { onShutdown } from "./shutdown.js";
const env = readEnvironment();
const dependencies = services(env);
const server = createApp(env.WEB_ORIGIN, dependencies.ready).listen(
  env.PORT,
  () => logger.info({ port: env.PORT }, "API listening"),
);
onShutdown(async () => {
  try {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  } finally {
    await dependencies.close();
  }
});
