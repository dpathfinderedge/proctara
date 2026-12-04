import "@fontsource-variable/inter";
import "./globals.css";
import "./identity.css";
import { Themes } from "@/components/theme";
import type { ReactNode } from "react";
export const metadata = {
  title: "Proctara",
  description: "Assessment and proctoring for training organizations.",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <Themes>
          <a className="skip" href="#content">
            Skip to content
          </a>
          {children}
        </Themes>
      </body>
    </html>
  );
}
