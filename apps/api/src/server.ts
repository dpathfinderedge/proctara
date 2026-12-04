import { createApp } from "./app.js";
import { readEnvironment } from "./config.js";
import { services } from "./services.js";
import { logger } from "./logger.js";
import { onShutdown } from "./shutdown.js";
import { identityRoutes } from "./identity/routes.js";
const env = readEnvironment();
const dependencies = services(env);
const app = createApp(
  env.WEB_ORIGIN,
  dependencies.ready,
  identityRoutes(dependencies.db, env),
);
app.set("trust proxy", env.TRUSTED_PROXY_CIDRS);
const server = app.listen(env.PORT, () =>
  logger.info({ port: env.PORT }, "API listening"),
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
