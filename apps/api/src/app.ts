import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cors from "cors";
import { logger } from "./logger.js";
import { openApi } from "./openapi.js";
import { IdentityError } from "./identity/errors.js";
import { ZodError } from "zod";
export function createApp(
  origin: string,
  checkReadiness: () => Promise<void>,
  identity?: express.Router,
) {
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
  if (identity) app.use(identity);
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
    if (error instanceof IdentityError) {
      if (error.retryAfterSeconds !== undefined)
        res.set("Retry-After", String(error.retryAfterSeconds));
      res
        .status(error.status)
        .json({ error: { code: error.code, message: error.message } });
      return;
    }
    if (
      error instanceof ZodError ||
      (error instanceof SyntaxError &&
        "status" in error &&
        error.status === 400)
    ) {
      res.status(400).json({
        error: {
          code: "INVALID_INPUT",
          message: "Check the submitted fields.",
        },
      });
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
