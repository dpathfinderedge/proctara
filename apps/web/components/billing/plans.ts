import type { billingPlan, billingTier } from "@proctara/contracts";
import type { z } from "zod";
export const names: Record<z.infer<typeof billingTier>, string> = {
  free: "Free",
  starter: "Starter",
  professional: "Professional",
  enterprise: "Enterprise",
  custom: "Custom",
};

type Plan = z.infer<typeof billingPlan>;
export const features: [string, (p: Plan) => boolean][] = [
  ["Bank imports", (p) => p.bankImports],
  ["Cohorts", (p) => p.capabilities.includes("cohortManagement")],
  ["Live monitoring", (p) => p.capabilities.includes("browserProctoring")],
  ["Webcam evidence", (p) => p.capabilities.includes("webcamProctoring")],
  ["Report exports", (p) => p.capabilities.includes("reportExports")],
];
