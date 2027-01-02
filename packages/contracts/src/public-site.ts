import { z } from "zod";
import { billingOverview } from "./billing.js";
export const publicSite = z.strictObject({
  catalog: billingOverview.shape.catalog,
  contact: z.enum(["preview", "available", "unavailable"]),
});
