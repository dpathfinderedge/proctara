import type { UseFormRegisterReturn } from "react-hook-form";
import { Bell } from "lucide-react";
import { control } from "@/components/ui/styles";
const choices = [
  { minutes: 0, label: "Off" },
  { minutes: 15, label: "15 minutes before" },
  { minutes: 60, label: "1 hour before" },
  { minutes: 1440, label: "1 day before" },
];
export function reminderLabel(minutes: number) {
  return choices.find((choice) => choice.minutes === minutes)?.label;
}
export function Reminders({ field }: { field: UseFormRegisterReturn }) {
  return (
    <div className="col-span-full grid gap-1.5">
      <label>
        <span className="flex items-center gap-2">
          <Bell size={15} className="text-primary" />
          Learner reminders
        </span>
        <select className={control} aria-describedby="reminder-help" {...field}>
          {choices.map(({ minutes, label }) => (
            <option key={minutes} value={minutes}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p id="reminder-help" className="text-xs text-muted-foreground">
        Remind learners before opening and their own deadline. Past reminders
        and deadline reminders before opening are skipped.
      </p>
    </div>
  );
}
