import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import clsx from "clsx";
import { ChevronDown } from "lucide-react";

type ToolPart = ToolUIPart | DynamicToolUIPart;

function traceStatus(part: ToolPart): { label: string; className: string } {
  if (part.state === "output-available") {
    return { label: "GUARDRAIL PASSED", className: "bg-safe/15 text-emerald-300" };
  }
  if (part.state !== "output-error") {
    return { label: "RUNNING", className: "bg-white/10 text-slate-300 motion-safe:animate-pulse" };
  }
  return part.errorText.startsWith("GUARDRAIL_")
    ? { label: "GUARDRAIL BLOCKED", className: "bg-red-500/20 text-red-300" }
    : { label: "FAILED", className: "bg-amber-400/15 text-amber-200" };
}

/** Shows what each tool was asked to do and whether the server allowed it. */
export function ToolTrace({ parts }: { parts: ToolPart[] }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium text-slate-500">Tool Call &amp; Guardrail Trace</h3>
      {parts.map((part) => (
        <TraceCard key={part.toolCallId} part={part} />
      ))}
    </div>
  );
}

function TraceCard({ part }: { part: ToolPart }) {
  const { label, className } = traceStatus(part);
  const failed = part.state === "output-error";

  return (
    <details open={failed} className="group rounded-xl border border-white/10 bg-canvas/50 text-sm">
      <summary className="flex list-none items-center gap-2 px-3 py-2 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0 text-slate-500 transition-transform group-open:rotate-180" aria-hidden />
        <code className="min-w-0 truncate font-mono text-xs text-slate-200 sm:text-sm">{getToolName(part)}</code>
        <span className={clsx("ml-auto shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold sm:text-[11px]", className)}>
          {label}
        </span>
      </summary>
      <div className="space-y-2 border-t border-white/10 p-3">
        {failed && <p className="text-red-200">{part.errorText}</p>}
        <Json title="Input" value={part.input} />
        {part.state === "output-available" && <Json title="Result" value={part.output} />}
      </div>
    </details>
  );
}

function Json({ title, value }: { title: string; value: unknown }) {
  return (
    <div>
      <p className="mb-1 text-xs text-slate-500">{title}</p>
      <pre className="max-h-56 overflow-auto rounded-lg bg-black/30 p-2 font-mono text-xs text-slate-300">
        {JSON.stringify(value ?? {}, null, 2)}
      </pre>
    </div>
  );
}
