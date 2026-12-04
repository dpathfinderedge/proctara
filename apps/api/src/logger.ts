import pino from "pino";
export const logger = pino({
  redact: {
    paths: [
      "authorization",
      "cookie",
      "password",
      "token",
      "req.headers.authorization",
      "req.headers.cookie",
    ],
    censor: "[redacted]",
  },
});
