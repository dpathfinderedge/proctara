import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";
import { Redis } from "ioredis";
import type { Environment } from "./config.js";
import { logger } from "./logger.js";
export function services(env: Environment) {
  const db = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: env.DATABASE_URL,
      connectionTimeoutMillis: 2500,
      query_timeout: 3000,
      statement_timeout: 3000,
      max: 5,
    }),
  });
  const redis = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    commandTimeout: 3000,
  });
  redis.on("error", () => logger.warn("Redis connection unavailable"));
  return {
    db,
    redis,
    async ready() {
      await Promise.all([db.$queryRaw`SELECT 1`, redis.ping()]);
    },
    async close() {
      redis.disconnect();
      await db.$disconnect();
    },
  };
}
