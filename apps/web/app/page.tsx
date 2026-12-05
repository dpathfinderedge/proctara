import { Activity, CheckCircle2, CircleAlert } from "lucide-react";
import { healthResponse } from "@proctara/contracts";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Shell } from "@/components/shell";
export const dynamic = "force-dynamic";
async function isReady() {
  try {
    const res = await fetch(new URL("/api/v1/ready", process.env.API_ORIGIN), {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    });
    return (
      res.ok && healthResponse.parse(await res.json()).data.status === "ready"
    );
  } catch {
    return false;
  }
}
export default async function Home() {
  const ready = await isReady();
  const Indicator = ready ? CheckCircle2 : CircleAlert;
  return (
    <Shell context="public">
      <div className="intro">
        <Activity className="symbol" size={32} aria-hidden />
        <h1>Service status</h1>
        <p>Availability of the Proctara assessment service.</p>
      </div>
      <Card className="status">
        <div>
          <h2>Assessment service</h2>
          <p>API, database and queue connectivity</p>
        </div>
        <span className={ready ? "available" : "unavailable"}>
          <Indicator size={16} aria-hidden />
          {ready ? "Available" : "Unavailable"}
        </span>
      </Card>
      <nav className="entry-links" aria-label="Account">
        <Link href="/login">Sign in</Link>
        <Link href="/register">Create an organization</Link>
      </nav>
      {process.env.NODE_ENV === "development" && (
        <Link className="preview-link" href="/preview/admin">
          Explore development shells
        </Link>
      )}
    </Shell>
  );
}
