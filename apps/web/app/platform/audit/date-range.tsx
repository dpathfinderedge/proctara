"use client";

import { useState } from "react";
import { control } from "@/components/ui/styles";

export function DateRange({
  start,
  to,
}: {
  start: string | undefined;
  to: string | undefined;
}) {
  const [from, setFrom] = useState(start ?? "");
  return (
    <>
      <label>
        From (UTC)
        <input
          name="from"
          className={control}
          type="date"
          min="1000-01-01"
          max="9999-12-31"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
        />
      </label>
      <label>
        To (UTC)
        <input
          name="to"
          className={control}
          type="date"
          min={from || "1000-01-01"}
          max="9999-12-31"
          defaultValue={to}
        />
      </label>
    </>
  );
}
