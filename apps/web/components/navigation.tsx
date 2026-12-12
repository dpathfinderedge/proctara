import Link from "next/link";
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  ClipboardList,
  CreditCard,
  FileCheck,
  FileClock,
  Files,
  Gauge,
  History,
  LayoutDashboard,
  LifeBuoy,
  ListChecks,
  Mail,
  PlusSquare,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

type Item = readonly [string, LucideIcon];
const items: Record<string, readonly Item[]> = {
  admin: [
    ["Dashboard", LayoutDashboard],
    ["Users", Users],
    ["Invitations", Mail],
    ["Cohorts", Building2],
    ["Assessments", ClipboardList],
    ["Results & Analytics", BarChart3],
    ["Audit Logs", History],
    ["Billing", Wallet],
    ["Organization Settings", Settings],
  ],
  instructor: [
    ["Dashboard", LayoutDashboard],
    ["Assessments", ClipboardList],
    ["Create Assessment", PlusSquare],
    ["Question Bank", BookOpen],
    ["Assignments", Files],
    ["Live Monitoring", Activity],
    ["Grading", FileCheck],
    ["Results", BarChart3],
    ["Settings", Settings],
  ],
  learner: [
    ["Dashboard", LayoutDashboard],
    ["My Assessments", ClipboardList],
    ["Results", BarChart3],
    ["Notifications", Bell],
    ["Settings", Settings],
  ],
  platform: [
    ["Overview", Gauge],
    ["Organizations", Building2],
    ["Subscriptions", FileClock],
    ["Plans", ListChecks],
    ["Payments", CreditCard],
    ["Usage", BarChart3],
    ["Support", LifeBuoy],
    ["Audit Logs", History],
    ["Platform Settings", Settings],
  ],
};
export function PreviewNavigation({
  context,
  label,
}: {
  context: string;
  label: string;
}) {
  return (
    <nav aria-label={label + " navigation"}>
      <ul>
        {items[context]?.map(([name, Icon], index) => (
          <li key={name}>
            {index === 0 ? (
              <Link href={"/preview/" + context} aria-current="page">
                <Icon size={17} aria-hidden />
                {name}
              </Link>
            ) : (
              <span
                className="flex items-center gap-3 py-2 text-muted-foreground"
                aria-disabled="true"
              >
                <Icon size={17} aria-hidden />
                {name}
              </span>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
