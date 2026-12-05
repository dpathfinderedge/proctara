ALTER TABLE "Plan" ADD COLUMN "capabilities" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "Plan" ADD CONSTRAINT "supported_plan_capabilities"
  CHECK ("capabilities" <@ ARRAY['cohortManagement', 'browserProctoring', 'webcamProctoring', 'reportExports']::TEXT[]);
