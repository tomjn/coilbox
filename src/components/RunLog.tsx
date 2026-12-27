import type { LucideIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

/** The output of a command that is running, or a placeholder before the first
 *  line. The page scrolls it, through `endRef`. */
export function RunLog({
  lines,
  endRef,
  icon: Icon,
  message,
}: {
  lines: readonly { stream: string; line: string }[];
  endRef: Ref<HTMLDivElement>;
  icon: LucideIcon;
  message: ReactNode;
}) {
  if (lines.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        <Icon size={26} className="opacity-30" />
        <p>{message}</p>
      </div>
    );
  }
  return (
    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
      {lines.map((l, i) => (
        <div
          // biome-ignore lint/suspicious/noArrayIndexKey: log lines are append-only, so the index is a stable key
          key={i}
          className={
            l.stream === "err"
              ? "text-amber-600 dark:text-amber-400"
              : "text-foreground/90"
          }
        >
          {l.line}
        </div>
      ))}
      <div ref={endRef} />
    </pre>
  );
}
