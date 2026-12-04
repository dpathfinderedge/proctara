import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cors from "cors";
import { logger } from "./logger.js";
import { openApi } from "./openapi.js";
export function createApp(origin: string, checkReadiness: () => Promise<void>) {
  const app = express();
  app.disable("x-powered-by");
  app.use(
    helmet(),
    cors({
      origin: (value, done) => done(null, value === origin),
      credentials: true,
    }),
  );
  app.use((req, res, next) => {
    const start = Date.now();
    res.once("finish", () =>
      logger.info(
        {
          method: req.method,
          status: res.statusCode,
          durationMs: Date.now() - start,
        },
        "HTTP request",
      ),
    );
    next();
  });
  app.get("/api/v1/health", (_req, res) => {
    res.json({ data: { status: "ok" } });
  });
  app.get("/api/v1/ready", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      await checkReadiness();
      res.json({ data: { status: "ready" } });
    } catch {
      res.status(503).json({
        error: {
          code: "SERVICE_UNAVAILABLE",
          message: "A required service is unavailable.",
        },
      });
    }
  });
  app.get("/api/v1/openapi.json", (_req, res) => {
    res.json(openApi);
  });
  app.use((_req, res) => {
    res
      .status(404)
      .json({ error: { code: "NOT_FOUND", message: "Resource not found." } });
  });
  const handleError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    logger.error("Request failed");
    res.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "Request could not be completed.",
      },
    });
  };
  app.use(handleError);
  return app;
}
