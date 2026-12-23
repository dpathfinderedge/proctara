import { z } from "zod";
import { examAnswer } from "@proctara/contracts";
export const sequence = z.array(
  z.object({ index: z.int(), options: z.array(z.int()) }),
);
export const answers = z.record(
  z.string(),
  z.union([examAnswer, z.array(z.uuid()).min(1).max(3)]),
);
