import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
const variants = {
  primary: "bg-primary text-primary-foreground shadow-xs hover:brightness-110",
  secondary:
    "border border-border bg-card text-foreground shadow-xs hover:border-primary/50 hover:text-primary",
  danger: "bg-destructive-soft text-destructive hover:underline",
  ghost: "text-primary hover:bg-accent",
};
type Variant = keyof typeof variants;
export function buttonStyles(variant: Variant = "primary") {
  return cn(
    "inline-flex min-h-10 max-w-full shrink-0 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm leading-5 font-semibold tracking-[-0.01em] motion-safe:transition-colors disabled:cursor-not-allowed disabled:opacity-50",
    variants[variant],
  );
}
export function Button({
  variant = "secondary",
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant?: Variant }) {
  return (
    <button
      type={type}
      className={cn(buttonStyles(variant), className)}
      {...props}
    />
  );
}
