export function Choices({
  options,
  multiple,
  value,
  onChange,
}: {
  options: string[];
  multiple: boolean;
  value: number[];
  onChange: (next: number[]) => void;
}) {
  return (
    <>
      {options.map((label, i) => (
        <label
          key={i}
          className="flex cursor-pointer items-center gap-3 rounded-xl border border-border p-4 hover:bg-accent/60 has-checked:border-primary has-checked:bg-primary/5"
        >
          <input
            className="size-4 shrink-0 accent-primary"
            type={multiple ? "checkbox" : "radio"}
            name="response"
            checked={value.includes(i)}
            onChange={(e) =>
              onChange(
                multiple
                  ? e.target.checked
                    ? [...value, i]
                    : value.filter((v) => v !== i)
                  : [i],
              )
            }
          />
          <span className="wrap-anywhere">{label}</span>
        </label>
      ))}
    </>
  );
}
