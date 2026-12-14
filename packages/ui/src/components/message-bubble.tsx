"use client";

import { Fragment } from "react";
import type { UIMessage } from "ai";
import Markdown from "react-markdown";
import { PREVIEW_REPAIR_PREFIX } from "@sdmx-surfer/core/assistant/ui";
import { useSurferProfile } from "./surfer-profile";

// What each tool call means to someone who has never heard of SDMx. A tool
// missing here falls back to a generic phrase, never its internal name.
const TOOL_LABELS: Record<string, string> = {
  list_dataflows: "Searching the data catalogue",
  get_dataflow_structure: "Reading how the dataset is organised",
  get_dimension_codes: "Looking up categories",
  check_time_availability: "Checking which years have data",
  get_data_availability: "Checking what data exists",
  get_indicator_coverage: "Checking country and year coverage",
  build_data_url: "Preparing the data query",
  probe_data_url: "Checking the query returns data",
  suggest_nonempty_queries: "Looking for a query that has data",
  get_codelist: "Reading a list of categories",
  validate_query: "Checking the query",
  compare_structures: "Comparing datasets",
  find_code_usage_across_dataflows: "Searching across datasets",
  update_dashboard: "Updating the dashboard",
};
const FALLBACK_TOOL_LABEL = "Working with the data";

interface ParsedTable {
  headers: string[];
  rows: string[][];
}

function splitTableCells(row: string): string[] {
  return row
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function normalizeInlineTableBlock(block: string): string {
  const trimmed = block.trim();

  if (trimmed.includes("\n")) {
    return trimmed;
  }

  const match = trimmed.match(
    /^(\|[\s\S]*?\|)\s+(\|(?:\s*:?-{3,}:?\s*\|)+)\s*([\s\S]*)$/,
  );

  if (!match) {
    return trimmed;
  }

  const [, headerRow, separatorRow, remainingRows] = match;
  const columnCount = splitTableCells(separatorRow).length;

  if (columnCount < 2) {
    return trimmed;
  }

  const rowPattern = new RegExp(`^\\s*\\|((?:[^|]*\\|){${columnCount}})`);
  const rows: string[] = [];
  let rest = remainingRows;

  while (rest.trim()) {
    const rowMatch = rest.match(rowPattern);

    if (!rowMatch) {
      return trimmed;
    }

    rows.push(`|${rowMatch[1]}`.trim());
    rest = rest.slice(rowMatch[0].length);
  }

  return [headerRow.trim(), separatorRow.trim(), ...rows].join("\n");
}

function parseTableBlock(block: string): ParsedTable | null {
  const normalized = normalizeInlineTableBlock(block).replace(/\r\n?/g, "\n");
  const lines = normalized
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 3 || !lines.every((line) => line.startsWith("|"))) {
    return null;
  }

  const headers = splitTableCells(lines[0]);
  const separator = splitTableCells(lines[1]);

  if (
    headers.length < 2 ||
    headers.length !== separator.length ||
    !separator.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, "")))
  ) {
    return null;
  }

  const rows = lines.slice(2).map(splitTableCells);

  if (rows.some((row) => row.length !== headers.length)) {
    return null;
  }

  return { headers, rows };
}

function MarkdownTable({ table }: { table: ParsedTable }) {
  return (
    <div className="mb-2 overflow-x-auto last:mb-0">
      <table className="w-full border-separate border-spacing-0 text-xs text-on-surface">
        <thead>
          <tr>
            {table.headers.map((header) => (
              <th
                key={header}
                className="border-b border-outline-variant/40 bg-surface-high/40 px-2 py-1.5 text-left font-semibold"
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, rowIndex) => (
            <tr key={`row-${rowIndex}`}>
              {row.map((cell, cellIndex) => (
                <td
                  key={`cell-${rowIndex}-${cellIndex}`}
                  className="border-b border-outline-variant/20 px-2 py-1.5 align-top"
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkdownContent({
  children,
  className,
}: {
  children: string;
  className?: string;
}) {
  const blocks = children
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  return (
    <div className={className}>
      {blocks.map((block, index) => {
        const table = parseTableBlock(block);

        if (table) {
          return <MarkdownTable key={`table-${index}`} table={table} />;
        }

        return (
          <Fragment key={`markdown-${index}`}>
            <Markdown
              components={{
                p: ({ children: c }) => (
                  <p className="mb-2 last:mb-0">{c}</p>
                ),
                strong: ({ children: c }) => (
                  <strong className="font-semibold">{c}</strong>
                ),
                em: ({ children: c }) => <em className="italic">{c}</em>,
                ul: ({ children: c }) => (
                  <ul className="mb-2 ml-4 list-disc space-y-0.5 last:mb-0">{c}</ul>
                ),
                ol: ({ children: c }) => (
                  <ol className="mb-2 ml-4 list-decimal space-y-0.5 last:mb-0">{c}</ol>
                ),
                li: ({ children: c }) => <li>{c}</li>,
                code: ({ children: c, className: cn }) => {
                  const isBlock = cn?.includes("language-");
                  if (isBlock) {
                    return (
                      <code className="block overflow-x-auto rounded-[var(--radius-md)] bg-surface-high/60 p-3 font-mono text-xs">
                        {c}
                      </code>
                    );
                  }
                  return (
                    <code className="rounded-[var(--radius-sm)] bg-surface-high/60 px-1 py-0.5 font-mono text-xs">
                      {c}
                    </code>
                  );
                },
                pre: ({ children: c }) => (
                  <pre className="mb-2 last:mb-0">{c}</pre>
                ),
                h1: ({ children: c }) => (
                  <h1 className="mb-1 text-base font-bold">{c}</h1>
                ),
                h2: ({ children: c }) => (
                  <h2 className="mb-1 text-sm font-bold">{c}</h2>
                ),
                h3: ({ children: c }) => (
                  <h3 className="mb-1 text-sm font-semibold">{c}</h3>
                ),
                a: ({ href, children: c }) => (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary underline decoration-primary/30 hover:decoration-primary"
                  >
                    {c}
                  </a>
                ),
                blockquote: ({ children: c }) => (
                  <blockquote className="mb-2 border-l-2 border-secondary/30 pl-3 italic last:mb-0">
                    {c}
                  </blockquote>
                ),
                hr: () => <hr className="my-2 border-outline-variant/20" />,
              }}
            >
              {block}
            </Markdown>
          </Fragment>
        );
      })}
    </div>
  );
}

interface ToolStep {
  label: string;
  state: "done" | "pending" | "failed";
}

function toolStep(part: UIMessage["parts"][number], isStreaming: boolean): ToolStep | null {
  if (!part.type.startsWith("tool-") && part.type !== "dynamic-tool") return null;
  const toolPart = part as { type: string; toolName?: string; state: string };
  const toolName = toolPart.toolName ?? toolPart.type.slice("tool-".length);
  const done = toolPart.state === "output-available";
  // A call still unfinished once its message stopped streaming was cut off
  // (stream timeout, dropped connection) and never will finish.
  const pending = !done && toolPart.state !== "output-error" && isStreaming;
  return {
    label: TOOL_LABELS[toolName] ?? FALLBACK_TOOL_LABEL,
    state: done ? "done" : pending ? "pending" : "failed",
  };
}

function StepDot({ state }: { state: ToolStep["state"] }) {
  return (
    <span
      aria-hidden
      className={
        "inline-block h-2 w-2 shrink-0 rounded-full " +
        (state === "done"
          ? "bg-secondary"
          : state === "pending"
            ? "bg-secondary-fixed-dim motion-safe:animate-pulse"
            : "bg-red-600")
      }
    />
  );
}

/**
 * A run of tool calls folded into one line: what is happening now while the
 * reply streams, a count once it is done. The steps stay one click away.
 */
function ToolSteps({ steps }: { steps: ToolStep[] }) {
  const current = steps.findLast((s) => s.state === "pending");
  const failed = steps.filter((s) => s.state === "failed").length;
  const count = steps.length === 1 ? "1 step" : steps.length + " steps";
  const summary = current
    ? current.label + "…"
    : failed > 0
      ? count + ", " + (failed === 1 ? "1 did not finish" : failed + " did not finish")
      : "Worked with the data · " + count;

  return (
    <details className="group my-1.5 rounded-[var(--radius-md)] bg-white/50">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-[var(--radius-md)] px-3 py-2 text-xs font-medium text-on-surface-variant [&::-webkit-details-marker]:hidden">
        <StepDot state={current ? "pending" : failed > 0 ? "failed" : "done"} />
        <span className="min-w-0 flex-1">{summary}</span>
        {current && <span className="shrink-0 tabular-nums">{count}</span>}
        <svg
          aria-hidden
          className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
        </svg>
      </summary>
      <ol className="space-y-1.5 px-3 pb-2.5 pt-0.5">
        {steps.map((step, i) => (
          <li key={i} className="flex items-center gap-2 text-xs text-on-surface-variant">
            <StepDot state={step.state} />
            {step.label}
            {step.state === "failed" && " (did not finish)"}
          </li>
        ))}
      </ol>
    </details>
  );
}

export function MessageBubble({
  message,
  isStreaming,
}: {
  message: UIMessage;
  /** True while this message is the one the model is still writing. */
  isStreaming: boolean;
}) {
  const { productName } = useSurferProfile();
  if (message.role === "user") {
    const text = message.parts
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("");

    // Sent by the builder, not typed by the user: show what is happening.
    if (text.startsWith(PREVIEW_REPAIR_PREFIX)) {
      return (
        <p className="flex items-center justify-center gap-2 px-4 text-center text-xs text-on-surface-variant">
          <svg aria-hidden className="h-3.5 w-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M11.42 15.17L17.25 21A2.652 2.652 0 0021 17.25l-5.877-5.877M11.42 15.17l2.496-3.03c.317-.384.74-.626 1.208-.766M11.42 15.17l-4.655 5.653a2.548 2.548 0 11-3.586-3.586l6.837-5.63m5.108-.233c.55-.164 1.163-.188 1.743-.14a4.5 4.5 0 004.486-6.336l-3.276 3.277a3.004 3.004 0 01-2.25-2.25l3.276-3.276a4.5 4.5 0 00-6.336 4.486c.091 1.076-.071 2.264-.904 2.95l-.102.085" />
          </svg>
          The preview found a problem with a panel. {productName} is fixing it.
        </p>
      );
    }

    return (
      <div className="flex justify-end">
        <div className="ml-12 max-w-[85%]">
          <div className="bg-primary rounded-[var(--radius-xl)] rounded-tr-none px-4 py-3 text-on-primary shadow-md">
            <p className="sr-only">You:</p>
            <p className="whitespace-pre-wrap text-sm leading-relaxed">{text}</p>
          </div>
        </div>
      </div>
    );
  }

  // Assistant reply: text parts as Markdown, each run of tool calls folded
  // into one line.
  const blocks: Array<{ kind: "text"; text: string } | { kind: "steps"; steps: ToolStep[] }> = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      blocks.push({ kind: "text", text: part.text });
      continue;
    }
    const step = toolStep(part, isStreaming);
    if (!step) continue;
    const last = blocks[blocks.length - 1];
    if (last?.kind === "steps") last.steps.push(step);
    else blocks.push({ kind: "steps", steps: [step] });
  }

  return (
    <div className="flex justify-start">
      <div className="mr-8 max-w-[90%] rounded-[var(--radius-xl)] rounded-tl-none bg-secondary-container px-4 py-3 text-on-secondary-container shadow-ambient">
        <p className="sr-only">{productName}:</p>
        {blocks.map((block, i) =>
          block.kind === "text" ? (
            <MarkdownContent key={i} className="text-sm leading-relaxed text-on-surface">
              {block.text}
            </MarkdownContent>
          ) : (
            <ToolSteps key={i} steps={block.steps} />
          ),
        )}
      </div>
    </div>
  );
}
