"use client";
import { useSelectedLayoutSegment } from "next/navigation";
import { Building2, LayoutDashboard } from "lucide-react";

export function PlatformNav() {
  const current = useSelectedLayoutSegment();
  return (
    <nav
      aria-label="Platform navigation"
      className="mx-auto flex max-w-6xl gap-6 px-4 sm:px-8"
    >
      {[
        { segment: null, label: "Overview", Icon: LayoutDashboard },
        { segment: "organizations", label: "Organizations", Icon: Building2 },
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
