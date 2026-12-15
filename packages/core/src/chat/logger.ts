import { db } from "../db";
import { usageLogs } from "../db/schema";
import { isSpendUsd } from "../models/model-pricing";
import type { LanguageModelUsage } from "ai";
import type { KeySource, StepCost } from "../models/model-gateways";
import type { TurnTimings } from "./turn-timings";

export interface ChatLogEntry {
  timestamp: string;
  userId: string;
  sessionId: string;
  requestId: string;
  userMessage: string;
  aiResponse: string;
  toolCalls: Array<{
    name: string;
    args: unknown;
    resultPreview: string;
    stepNumber: number;
  }>;
  dashboardConfigIds: string[];
  errors: string[];
  tokenUsage?: { input: number; output: number };
  durationMs: number;
  stepCount: number;
  model?: string;
  provider?: string;
  keySource?: KeySource;
}

/** Truncate a value to a short preview string for logging */
function preview(value: unknown, maxLen = 300): string {
  // JSON.stringify(undefined) is undefined, not a string: a tool with no
  // output must still preview.
  const s = typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen) + "...";
}

/** Safely truncate args for logging — returns the value, or a truncated string form */
function safePreviewArgs(args: unknown, maxLen: number): unknown {
  const json = JSON.stringify(args) ?? "";
  if (json.length <= maxLen) return args;
  // Too large to store fully — store a truncated string representation instead
  return { _truncated: json.slice(0, maxLen) + "..." };
}

export function createRequestLogger(userId: string, sessionId: string) {
  const requestId =
    Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const startTime = Date.now();
  const toolCalls: ChatLogEntry["toolCalls"] = [];
  const dashboardConfigIds: string[] = [];
  const errors: string[] = [];
  let userMessage = "";
  let aiResponse = "";
  let stepCount = 0;
  let model: string | undefined;
  let provider: string | undefined;
  let keySource: KeySource | undefined;
  // What the turn's completed steps cost the platform and used, summed as
  // each step ends, so a turn that fails or is aborted still records them.
  // cost_usd stays null when no step had a figure: on a platform key source
  // that means unknown, on "byok" that the platform paid nothing.
  let paidUsd: number | null = null;
  // Steps whose cost the budget cannot count: no figure, or one that is not
  // spend (negative or non-finite), which would corrupt the sum.
  let unknownCostSteps = 0;
  let tokens: { input: number; output: number } | null = null;
  let written: Promise<void> | null = null;
  let stepTimings: TurnTimings | null = null;

  async function write(): Promise<void> {
    if (unknownCostSteps > 0) {
      console.warn(
        "[logger] " + unknownCostSteps + " step(s) of " + provider + "/" + model + " on " + keySource +
          " had no usable reported cost and no list price for their usage: AI_BUDGET_CAP_USD does not count them (request " +
          requestId + ")",
      );
    }
    try {
      await db.insert(usageLogs).values({
        user_id: userId,
        session_id: sessionId === "anonymous" ? null : sessionId,
        request_id: requestId,
        user_message: preview(userMessage, 500),
        ai_response: preview(aiResponse, 1000),
        tool_calls: toolCalls,
        dashboard_config_ids: dashboardConfigIds,
        errors: errors,
        input_tokens: tokens?.input ?? null,
        output_tokens: tokens?.output ?? null,
        duration_ms: Date.now() - startTime,
        step_count: stepCount,
        model: model ?? null,
        provider: provider ?? null,
        key_source: keySource ?? null,
        cost_usd: paidUsd === null ? null : paidUsd.toString(),
        step_timings: stepTimings,
      });
    } catch (err) {
      // Never let logging failures affect the request
      console.warn("[logger] Failed to insert usage log:", err);
    }
  }

  return {
    requestId,

    setUserMessage(msg: string) {
      userMessage = msg;
    },

    setModelInfo(m: string, p: string, ks?: KeySource) {
      model = m;
      provider = p;
      keySource = ks;
    },

    /** A completed agent step, whatever later ends the turn. */
    recordStep(cost: StepCost, usage: LanguageModelUsage) {
      tokens = {
        input: (tokens?.input ?? 0) + (usage.inputTokens ?? 0),
        output: (tokens?.output ?? 0) + (usage.outputTokens ?? 0),
      };
      if (cost.kind === "paid" && isSpendUsd(cost.usd)) paidUsd = (paidUsd ?? 0) + cost.usd;
      else if (cost.kind !== "own-key") unknownCostSteps += 1;
    },

    setStepTimings(timings: TurnTimings) {
      stepTimings = timings;
    },

    recordToolCall(
      name: string,
      args: unknown,
      result: unknown,
      step: number,
    ) {
      toolCalls.push({
        name,
        args: safePreviewArgs(args, 500),
        resultPreview: preview(result),
        stepNumber: step,
      });
      stepCount = Math.max(stepCount, step + 1);

      if (name === "update_dashboard") {
        const r = result as { dashboard?: { id?: string } } | null;
        if (r?.dashboard?.id) {
          dashboardConfigIds.push(r.dashboard.id);
        }
      }
    },

    recordError(error: string) {
      errors.push(error);
    },

    setAiResponse(text: string) {
      aiResponse = text;
    },

    /**
     * Writes the turn's usage row, once: a stream can end through more than
     * one callback (an error, then an abort), and a second row would count a
     * second turn against the daily cap. Never rejects.
     */
    flush(): Promise<void> {
      written ??= write();
      return written;
    },
  };
}

/** One turn's usage row, as the chat handlers fill it in. */
export type RequestLogger = ReturnType<typeof createRequestLogger>;
