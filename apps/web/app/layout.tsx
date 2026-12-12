import "@fontsource-variable/inter";
import "./globals.css";
import { Themes } from "@/components/theme";
import type { ReactNode } from "react";
export const metadata = {
  title: "Proctara",
  description: "Assessment and proctoring for training organizations.",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh bg-background font-sans text-sm leading-relaxed text-foreground antialiased [&_:focus-visible]:outline-2 [&_:focus-visible]:outline-offset-3 [&_:focus-visible]:outline-primary [&_button:enabled]:cursor-pointer [&_summary]:cursor-pointer">
        <Themes>
          <a
            className="fixed -top-24 left-4 z-50 rounded-lg bg-card px-4 py-2 text-primary shadow-md focus:top-4"
            href="#content"
          >
            Skip to content
          </a>
          {children}
        </Themes>
      </body>
    </html>
  );
}
