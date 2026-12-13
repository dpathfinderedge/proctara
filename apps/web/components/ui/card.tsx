import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "min-w-0 rounded-2xl border border-border bg-card p-5 shadow-[0_2px_5px_#151b3705] sm:p-6 [&>h2+p]:mt-1 [&>section+section]:mt-6 [&>section+section]:border-t [&>section+section]:border-border [&>section+section]:pt-6",
        className,
      )}
      {...props}
    />
  );
}
