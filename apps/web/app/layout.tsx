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
            className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:text-primary focus:shadow-md"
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
