"use client";
import { NoticeProvider, NoticeBell } from "./identity/notifications";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";
import {
  Activity,
  CalendarDays,
  CreditCard,
  LibraryBig,
  LayoutGrid,
  Users,
  ClipboardList,
  GraduationCap,
  Layers3,
  ChartNoAxesCombined,
  ChartColumn,
  History,
  Settings2,
  ShieldCheck,
  ChevronsUpDown,
  Menu,
  X,
  UserRound,
  Building2,
  ChevronRight,
  type LucideIcon,
} from "lucide-react";
import { Brand } from "./brand";
import { ThemeControl } from "./theme";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";

export type WorkspaceInfo = {
  organization: string;
  role: "admin" | "learner" | "instructor";
  userId: string;
  organizationId: string | null;
  user: string;
  platform: boolean;
};
const labels = {
  admin: "Organization Admin",
  learner: "Learner",
  instructor: "Instructor",
};
type Item = [string, string, LucideIcon];
function linksFor(info: WorkspaceInfo) {
  const items: Item[] = [["Workspace", "/workspace", LayoutGrid]];
  items.push(["Dashboard", "/workspace/dashboard", ChartNoAxesCombined]);
  if (info.role === "admin")
    items.push(
      ["Members", "/workspace/members", Users],
      ["Assessments", "/workspace/assessments", ClipboardList],
    );
  if (info.role === "instructor")
    items.push(
      ["Assessments", "/workspace/assessments", ClipboardList],
      ["Assignments", "/workspace/assignments", CalendarDays],
      ["Live monitoring", "/workspace/monitoring", Activity],
      ["Question bank", "/workspace/question-bank", LibraryBig],
    );
  if (info.role === "learner")
    items.push(
      ["My assessments", "/workspace/my-assessments", ClipboardList],
      ["Results", "/workspace/results", ChartNoAxesCombined],
    );
  if (info.role !== "learner")
    items.push(
      ["Results & analytics", "/workspace/analytics", ChartColumn],
      ["Learners", "/workspace/learners", GraduationCap],
      ["Cohorts", "/workspace/cohorts", Layers3],
    );
  if (info.role === "admin")
    items.push(
      ["Billing", "/workspace/billing", CreditCard],
      ["Audit log", "/workspace/audit", History],
      ["Organization settings", "/workspace/settings", Settings2],
    );
  if (info.platform) items.push(["Platform", "/platform", ShieldCheck]);
  return items;
}
function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0])
    .join("")
    .toUpperCase();
}
export function WorkspaceLayout({
  info,
  children,
}: {
  info: WorkspaceInfo;
  children: ReactNode;
}) {
  const path = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const items = linksFor(info);
  const active = items.find(
    ([, href]) =>
      path === href || (href !== "/workspace" && path.startsWith(href + "/")),
  );
  const Icon = active?.[2] ?? UserRound;
  const close = () => drawer.current?.close();
  const sidebar = (
    <div className="flex h-full min-h-0 flex-col bg-card">
      <div className="flex h-17 shrink-0 items-center justify-between px-6">
        <Brand />
        <button
          aria-label="Close navigation"
          onClick={close}
          className="rounded-md p-2 lg:hidden"
        >
          <X size={20} />
        </button>
      </div>
      <Link
        onClick={close}
        href="/workspace#switch-organization"
        aria-label={"Switch organization, " + info.organization}
        className="mx-4 my-4 flex items-center gap-2.5 rounded-xl border border-border p-2.5 hover:bg-background"
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
          <Building2 size={18} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">
            {info.organization}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {labels[info.role]}
          </span>
        </span>
        <ChevronsUpDown size={15} className="shrink-0 text-muted-foreground" />
      </Link>
      <nav
        aria-label="Workspace navigation"
        className="flex-1 space-y-1 overflow-y-auto px-4 py-2"
      >
        {items.map(([label, href, Glyph]) => (
          <Link
            key={href}
            href={href}
            onClick={close}
            aria-current={active?.[1] === href ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-[13px] font-medium",
              active?.[1] === href
                ? "bg-accent font-semibold text-primary"
                : "text-muted-foreground hover:bg-background hover:text-foreground",
            )}
          >
            <Glyph size={18} strokeWidth={1.8} aria-hidden />
            {label}
          </Link>
        ))}
      </nav>
      <div className="border-t border-border p-4">
        <Link
          onClick={close}
          href="/account"
          aria-label="Account"
          className="flex items-center gap-3 rounded-xl p-2 hover:bg-background"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-xs font-bold text-primary">
            {initials(info.user)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold">
              {info.user}
            </span>
            <span className="block text-xs text-muted-foreground">
              Account settings
            </span>
          </span>
          <ChevronRight size={16} className="text-muted-foreground" />
        </Link>
      </div>
    </div>
  );
  return (
    <NoticeProvider
      key={info.userId + ":" + info.organizationId}
      userId={info.userId}
      organizationId={info.organizationId}
    >
      <div className="min-h-dvh lg:grid lg:grid-cols-[248px_minmax(0,1fr)]">
        <aside className="hidden border-r border-border bg-card lg:block">
          <div className="sticky top-0 h-dvh">{sidebar}</div>
        </aside>
        <dialog
          ref={drawer}
          aria-label="Navigation"
          className="fixed inset-y-0 left-0 m-0 h-dvh max-h-dvh w-72 max-w-[90vw] bg-card text-foreground shadow-2xl backdrop:bg-slate-950/45"
        >
          {sidebar}
        </dialog>
        <div className="min-w-0">
          <header className="flex h-17 items-center gap-3 border-b border-border bg-card px-4 sm:px-7 lg:px-10">
            <button
              onClick={() => drawer.current?.showModal()}
              aria-label="Open navigation"
              className="-ml-2 p-2 lg:hidden"
            >
              <Menu size={21} />
            </button>
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[13px] font-medium">
              <Icon
                aria-hidden
                size={17}
                className="shrink-0 text-muted-foreground"
              />
              <span className="truncate">{active?.[0] ?? "Account"}</span>
            </div>
            <NoticeBell userId={info.userId} />
            <ThemeControl />
          </header>
          {children}
        </div>
      </div>
    </NoticeProvider>
  );
}
