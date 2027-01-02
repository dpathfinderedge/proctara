import { createApp } from "./app.js";
import { readEnvironment } from "./config.js";
import { services } from "./services.js";
import { logger } from "./logger.js";
import { onShutdown } from "./shutdown.js";
import { identityRoutes } from "./identity/routes.js";
import { createIdentity } from "./identity/auth.js";
import { liveProgress } from "./assignments/live.js";
const env = readEnvironment();
const dependencies = services(env);
const auth = createIdentity(dependencies.db, env);
const live = liveProgress(
  dependencies.db,
  auth,
  env.WEB_ORIGIN,
  dependencies.redis,
  env.APP_ENV,
);
const app = createApp(
  env.WEB_ORIGIN,
  dependencies.ready,
  identityRoutes(dependencies.db, env, auth, live, dependencies.redis),
);
app.set("trust proxy", env.TRUSTED_PROXY_CIDRS);
const server = app.listen(env.PORT, () =>
  logger.info({ port: env.PORT }, "API listening"),
);
live.io.attach(server);
onShutdown(async () => {
  try {
    await live.close();
  } finally {
    await dependencies.close();
  }
});
