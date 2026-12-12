import Link from "next/link";
export function Brand() {
  return (
    <Link
      href="/"
      className="inline-flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.055em] text-foreground"
    >
      <svg
        className="size-8 text-primary"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden
      >
        <path
          d="M3 7 16 1l13 6v9c0 7-6.5 12-13 15C9.5 28 3 23 3 16z"
          fill="currentColor"
        />
        <path
          d="M10 21V10h7.5a4 4 0 0 1 0 8H10"
          className="stroke-primary-foreground"
          strokeWidth="3.2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </svg>
      Proctara
    </Link>
  );
}
