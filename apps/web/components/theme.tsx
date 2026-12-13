"use client";
import { ThemeProvider, useTheme } from "next-themes";
import { useSyncExternalStore, type ReactNode } from "react";
import { Monitor, Moon, Sun, ChevronDown } from "lucide-react";
const subscribe = () => () => {};
export function Themes({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
    >
      {children}
    </ThemeProvider>
  );
}
export function ThemeControl() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const value = mounted ? theme : "system";
  const Icon = value === "dark" ? Moon : value === "light" ? Sun : Monitor;
  return (
    <label className="relative inline-flex shrink-0 items-center rounded-lg border border-border bg-card text-muted-foreground hover:text-foreground">
      <Icon
        aria-hidden
        size={16}
        className="pointer-events-none absolute left-3"
      />
      <span className="sr-only">Appearance</span>
      <select
        className="h-9 w-10 cursor-pointer appearance-none rounded-lg bg-transparent text-transparent sm:w-auto sm:pr-8 sm:pl-9 sm:text-xs sm:font-medium sm:text-foreground [&>option]:bg-card [&>option]:text-foreground"
        disabled={!mounted}
        value={value}
        onChange={(e) => setTheme(e.target.value)}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
      <ChevronDown
        size={14}
        className="pointer-events-none absolute right-2 hidden sm:block"
        aria-hidden
      />
    </label>
  );
}
