"use client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export default function PlatformError({ reset }: { reset: () => void }) {
  return (
    <Card role="alert">
      <h1 className="text-xl font-semibold">Platform data unavailable</h1>
      <p className="my-4 text-sm text-muted-foreground">
        We couldn't load the latest figures. Check your connection and try
        again.
      </p>
      <Button onClick={reset}>Try again</Button>
    </Card>
  );
}
