"use client";
import { cn } from "@/lib/utils";
import { useRef, useState } from "react";
import { Menu, X } from "lucide-react";
import { Brand } from "@/components/brand";
import { ThemeControl } from "@/components/theme";
import { buttonStyles } from "@/components/ui/button";
const links = [
  ["Features", "features"],
  ["How it works", "workflow"],
  ["Security", "security"],
  ["Pricing", "pricing"],
  ["Contact", "/contact"],
] as const;
export function Navigation() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header
      className="border-b border-border bg-card"
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
        <Brand />
        <div className="flex items-center gap-3 lg:order-last">
          <ThemeControl />
          <a
            href="/login"
            className="hidden px-1 font-semibold hover:text-primary sm:block"
          >
            Log in
          </a>
          <a
            href="/register"
            className={cn(buttonStyles(), "hidden sm:inline-flex")}
          >
            Get started free
          </a>
          <button
            ref={toggle}
            type="button"
            aria-expanded={open}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-controls="public-links"
            onClick={() => setOpen(!open)}
            className="grid size-11 place-items-center rounded-lg border border-border lg:hidden"
          >
            {open ? <X size={19} /> : <Menu size={19} />}
          </button>
        </div>
        <nav
          id="public-links"
          aria-label="Main"
          className={
            (open ? "grid" : "hidden") +
            " w-full gap-1 font-medium lg:flex lg:w-auto lg:items-center lg:gap-3 xl:gap-6"
          }
        >
          {links.map(([label, id]) => (
            <a
              key={id}
              href={id.startsWith("/") ? id : "/#" + id}
              className="inline-flex min-h-11 items-center text-muted-foreground hover:text-primary"
              onClick={() => setOpen(false)}
            >
              {label}
            </a>
          ))}
          <a href="/login" className="py-3 sm:hidden">
            Log in
          </a>
          <a href="/register" className={buttonStyles() + " sm:hidden"}>
            Get started free
          </a>
        </nav>
      </div>
    </header>
  );
}
export function Footer() {
  return (
    <footer className="border-t border-border bg-card">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-6 px-4 py-9 sm:px-8">
        <Brand />
        <nav
          aria-label="Footer"
          className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-muted-foreground [&_a]:inline-flex [&_a]:min-h-10 [&_a]:items-center [&_a:hover]:text-primary"
        >
          {links.map(([label, id]) => (
            <a key={id} href={id.startsWith("/") ? id : "/#" + id}>
              {label}
            </a>
          ))}
          <a href="/privacy">Privacy</a>
          <a href="/terms">Terms</a>
        </nav>
      </div>
    </footer>
  );
}
