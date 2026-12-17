export function QuestionText({ prompt }: { prompt: string }) {
  return (
    <>
      {prompt
        .split(/(\*\*[^*\n]+\*\*|_[^_\n]+_|`[^`\n]+`)/g)
        .map((s, i) =>
          i % 2 === 0 ? (
            s
          ) : s.startsWith("**") ? (
            <strong key={i}>{s.slice(2, -2)}</strong>
          ) : s.startsWith("_") ? (
            <em key={i}>{s.slice(1, -1)}</em>
          ) : (
            <code key={i}>{s.slice(1, -1)}</code>
          ),
        )}
    </>
  );
}
