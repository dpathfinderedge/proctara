import { PreviewNavigation } from "./navigation";
import { PanelsTopLeft } from "lucide-react";
import type { ReactNode } from "react";
import { ThemeControl } from "./theme";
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
function Brand() {
  return (
    <span className="brand">
      <PanelsTopLeft size={24} strokeWidth={2.4} aria-hidden />
      Proctara
    </span>
  );
}
export function Shell({
  context,
  children,
  links,
}: {
  context: Context;
  children: ReactNode;
  links?: ReactNode;
}) {
  const workspace = ["admin", "instructor", "learner", "platform"].includes(
    context,
  );
  const navigation = links ?? (
    <PreviewNavigation context={context} label={labels[context]} />
  );
  if (workspace)
    return (
      <div className="workspace">
        <aside>
          <Brand />
          <p>{labels[context]}</p>
          {navigation}
        </aside>
        <div>
          <header>
            <strong>{labels[context]}</strong>
            <ThemeControl />
          </header>
          <details className="mobile-nav">
            <summary>Navigation</summary>
            {navigation}
          </details>
          <main id="content">{children}</main>
        </div>
      </div>
    );
  return (
    <>
      <header>
        <Brand />
        {context !== "public" && <span>{labels[context]}</span>}
        <ThemeControl />
      </header>
      <main id="content" className={"surface " + context}>
        {children}
      </main>
    </>
  );
}
