import type { ReactNode } from "react";
import Link from "next/link";
import { CircleUserRound, ShieldCheck } from "lucide-react";
import { Brand } from "@/components/brand";
import { ThemeControl } from "@/components/theme";
import { PlatformNav } from "./platform-nav";

export default function PlatformLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-2 sm:gap-5">
            <Brand />
            <span className="inline-flex items-center gap-1.5 rounded-md bg-accent px-2 py-1 text-xs font-semibold text-primary">
              <ShieldCheck size={15} aria-hidden className="max-sm:hidden" />{" "}
              Platform Admin
            </span>
          </div>
          <nav
            aria-label="Account and appearance"
            className="ml-auto flex items-center gap-2 sm:gap-5"
          >
            <Link
              href="/account"
              className="inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-lg text-sm font-medium hover:text-primary"
            >
              <CircleUserRound size={18} aria-hidden />
              <span className="max-sm:sr-only">Account</span>
            </Link>
            <ThemeControl />
          </nav>
        </div>
        <PlatformNav />
      </header>
      <main
        id="content"
        className="mx-auto max-w-6xl space-y-6 px-4 py-7 sm:px-8 sm:py-10"
      >
        {children}
      </main>
    </>
  );
}
