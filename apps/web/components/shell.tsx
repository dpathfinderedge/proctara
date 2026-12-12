import { PreviewNavigation } from "./navigation";
import type { ReactNode } from "react";
import { ThemeControl } from "./theme";
import { Brand } from "./brand";
import { WorkspaceLayout, type WorkspaceInfo } from "./workspace-nav";
export const contexts = [
  "public",
  "auth",
  "admin",
  "instructor",
  "learner",
  "platform",
  "exam",
] as const;
export type Context = (typeof contexts)[number];
const labels: Record<Context, string> = {
  public: "",
  auth: "Account access",
  admin: "Organization Admin",
  instructor: "Instructor",
  learner: "Learner",
  platform: "Platform administration",
  exam: "Examination",
};
const typography =
  "min-w-0 wrap-anywhere [&_h1]:text-[1.75rem] [&_h1]:leading-tight [&_h1]:font-semibold [&_h1]:tracking-[-0.045em] sm:[&_h1]:text-[2rem] [&_h2]:text-[17px] [&_h2]:font-semibold [&_h2]:tracking-tight [&_h3]:font-semibold [&_p]:text-muted-foreground [&_small]:text-xs [&_small]:text-muted-foreground [&_a:not([class])]:font-medium [&_a:not([class])]:text-primary [&_a:not([class])]:hover:underline [&_[role=alert]]:rounded-lg [&_[role=alert]]:bg-destructive-soft [&_[role=alert]]:p-3 [&_[role=alert]]:text-destructive [&_form_[role=status]]:rounded-lg [&_form_[role=status]]:bg-success-soft [&_form_[role=status]]:p-3 [&_form_[role=status]]:text-success";
export function Shell({
  context,
  children,
  links,
  info,
}: {
  context: Context;
  children: ReactNode;
  links?: ReactNode;
  info?: WorkspaceInfo;
}) {
  if (info)
    return (
      <WorkspaceLayout info={info}>
        <main
          id="content"
          className={
            typography +
            " mx-auto w-full max-w-6xl px-4 py-6 sm:px-7 sm:py-9 lg:px-10"
          }
        >
          {children}
        </main>
      </WorkspaceLayout>
    );
  const preview = ["admin", "instructor", "learner", "platform"].includes(
    context,
  );
  return (
    <>
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex h-17 max-w-7xl items-center gap-5 px-5 sm:px-10">
          <Brand />
          {preview && (
            <span className="hidden text-muted-foreground sm:inline">
              {labels[context]}
            </span>
          )}
          <div className="ml-auto flex items-center gap-5">
            {links}
            <ThemeControl />
          </div>
        </div>
      </header>
      <main
        id="content"
        className={
          context === "public"
            ? "mx-auto max-w-7xl px-5 sm:px-10"
            : typography + " mx-auto max-w-4xl px-5 py-9 sm:px-10"
        }
      >
        {preview && !links && (
          <PreviewNavigation context={context} label={labels[context]} />
        )}
        {children}
      </main>
    </>
  );
}
