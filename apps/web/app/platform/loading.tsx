export default function Loading() {
  return (
    <div role="status" className="space-y-5">
      <span className="text-sm text-muted-foreground">
        Loading platform data…
      </span>
      <div
        aria-hidden
        className="h-64 rounded-2xl border border-border bg-card motion-safe:animate-pulse"
      />
    </div>
  );
}
