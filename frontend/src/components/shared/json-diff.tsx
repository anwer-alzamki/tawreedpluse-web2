"use client";

import { cn } from "@/lib/utils";

function isObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function fmt(v: unknown) {
  if (v === undefined) return "—";
  if (typeof v === "string") return v;
  return JSON.stringify(v);
}

/** Side-by-side key diff of two JSON payloads (audit log viewer). */
export function JsonDiff({ before, after, beforeLabel = "Before", afterLabel = "After" }: { before?: unknown; after?: unknown; beforeLabel?: string; afterLabel?: string }) {
  if (!isObject(before) && !isObject(after)) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <pre className="max-h-80 overflow-auto rounded-btn bg-muted p-3 text-xs" dir="ltr">
          {before === undefined || before === null ? "—" : JSON.stringify(before, null, 2)}
        </pre>
        <pre className="max-h-80 overflow-auto rounded-btn bg-muted p-3 text-xs" dir="ltr">
          {after === undefined || after === null ? "—" : JSON.stringify(after, null, 2)}
        </pre>
      </div>
    );
  }
  const b = isObject(before) ? before : {};
  const a = isObject(after) ? after : {};
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].sort();
  return (
    <div className="overflow-x-auto rounded-btn border border-border" dir="ltr">
      <table className="w-full text-xs">
        <thead className="bg-muted/60">
          <tr>
            <th className="px-3 py-2 text-left font-semibold">Field</th>
            <th className="px-3 py-2 text-left font-semibold">{beforeLabel}</th>
            <th className="px-3 py-2 text-left font-semibold">{afterLabel}</th>
          </tr>
        </thead>
        <tbody>
          {keys.map((k) => {
            const changed = JSON.stringify(b[k]) !== JSON.stringify(a[k]);
            return (
              <tr key={k} className={cn("border-t border-border align-top", changed && "bg-warning-soft/40")}>
                <td className="px-3 py-1.5 font-mono font-medium">{k}</td>
                <td className={cn("max-w-[280px] break-words px-3 py-1.5 font-mono", changed && k in b && "text-destructive")}>{fmt(b[k])}</td>
                <td className={cn("max-w-[280px] break-words px-3 py-1.5 font-mono", changed && k in a && "text-success")}>{fmt(a[k])}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
