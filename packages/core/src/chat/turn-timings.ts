/**
 * Where a chat turn's time goes, step by step: setup before the first model
 * call, the model's time to first output and to its last output, and each
 * tool call. Stored in usage_logs.step_timings (no message text, so it is
 * kept with the cost columns rather than redacted).
 *
 * All times are milliseconds from the start of the request.
 */

export interface ToolTiming {
  name: string;
  startMs: number;
  ms: number;
  ok: boolean;
}

export interface StepTiming {
  step: number;
  startMs: number;
  /** First model output of the step (text, reasoning or tool input): waiting plus thinking. */
  firstOutputMs: number | null;
  /** Last model output of the step: the model is done; what follows is tools. */
  lastOutputMs: number | null;
  endMs: number | null;
  tools: ToolTiming[];
}

export interface TurnTimings {
  steps: StepTiming[];
}

/** Stream chunks that are the model's own output, not a tool result. */
const MODEL_OUTPUT_CHUNKS: Record<string, true> = {
  "text-delta": true,
  "reasoning-delta": true,
  "tool-input-start": true,
  "tool-input-delta": true,
  "tool-call": true,
};

export function createTurnTimer(now: () => number = Date.now) {
  const t0 = now();
  const steps: StepTiming[] = [];
  const since = () => now() - t0;

  return {
    stepStarted(step: number) {
      steps.push({ step, startMs: since(), firstOutputMs: null, lastOutputMs: null, endMs: null, tools: [] });
    },

    chunk(type: string) {
      if (!MODEL_OUTPUT_CHUNKS[type]) return;
      const current = steps[steps.length - 1];
      if (!current) return;
      const at = since();
      current.firstOutputMs ??= at;
      current.lastOutputMs = at;
    },

    toolFinished(step: number | undefined, name: string, ms: number, ok: boolean) {
      const owner = step === undefined ? steps[steps.length - 1] : steps.find((s) => s.step === step);
      owner?.tools.push({ name, startMs: since() - ms, ms, ok });
    },

    stepFinished() {
      const current = steps[steps.length - 1];
      if (current && current.endMs === null) current.endMs = since();
    },

    summary(): TurnTimings {
      return { steps };
    },
  };
}
