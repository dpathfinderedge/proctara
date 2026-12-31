import { readEnvironment } from "../config.js";
import { services } from "../services.js";
import { grantFirstOperator } from "./platform.js";
import { z } from "zod";
const input = z
  .tuple([z.literal("--grant-first-platform-admin"), z.email()])
  .parse(process.argv.slice(2));
const dependencies = services(readEnvironment());
try {
  await dependencies.db.$transaction((tx) => grantFirstOperator(tx, input[1]));
} finally {
  await dependencies.close();
}
