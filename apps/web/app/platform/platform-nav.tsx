"use client";
import { useSelectedLayoutSegment } from "next/navigation";
import {
  Building2,
  ChartColumn,
  LayoutDashboard,
  LifeBuoy,
  ScrollText,
  Settings,
  Layers3,
  ReceiptText,
  SlidersHorizontal,
} from "lucide-react";

export function PlatformNav() {
  const current = useSelectedLayoutSegment();
  return (
    <nav
      aria-label="Platform navigation"
      className="mx-auto grid max-w-6xl grid-cols-2 gap-x-4 px-4 sm:grid-cols-3 sm:px-8 xl:flex xl:flex-wrap xl:justify-between xl:gap-x-1"
    >
      {[
        { segment: null, label: "Overview", Icon: LayoutDashboard },
        { segment: "organizations", label: "Organizations", Icon: Building2 },
        { segment: "subscriptions", label: "Subscriptions", Icon: Layers3 },
        { segment: "plans", label: "Plans", Icon: SlidersHorizontal },
        { segment: "payments", label: "Payments", Icon: ReceiptText },
        { segment: "usage", label: "Usage", Icon: ChartColumn },
        { segment: "support", label: "Support", Icon: LifeBuoy },
        { segment: "audit", label: "Audit logs", Icon: ScrollText },
        { segment: "settings", label: "Platform settings", Icon: Settings },
      ].map(({ segment, label, Icon }) => (
        <a
          key={label}
          href={segment ? "/platform/" + segment : "/platform"}
          aria-current={current === segment ? "page" : undefined}
          className="inline-flex min-h-11 items-center gap-2 border-b-2 border-transparent px-1 text-sm font-medium text-muted-foreground hover:text-primary aria-[current]:border-primary aria-[current]:text-primary"
        >
          <Icon size={16} aria-hidden />
          {label}
        </a>
      ))}
    </nav>
  );
}
