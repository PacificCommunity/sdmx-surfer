import { describe, expect, it } from "vitest";
import type { VisualRenderStatus } from "sdmx-dashboard-components";
import { previewRepairMessage } from "@sdmx-surfer/ui/internal/lib/use-preview-repair";
import {
  isRenderRejection,
  renderStatusErrors,
} from "@sdmx-surfer/ui/internal/lib/use-render-error-reports";
import { PREVIEW_REPAIR_PREFIX } from "@sdmx-surfer/ui/internal/lib/chat-ui";

describe("renderStatusErrors", () => {
  it("reports errored and empty visuals with their code's fix, and nothing for drawn ones", () => {
    const statuses: VisualRenderStatus[] = [
      { visualId: "pop", status: "rendered" },
      {
        visualId: "trade",
        status: "empty",
        error: { name: "SDMXRenderError", code: "ERR_EMPTY", message: "No observations" },
      },
      { visualId: "gdp", status: "loading" },
    ];

    const errors = renderStatusErrors(statuses, null);

    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('Panel "trade" failed [ERR_EMPTY]: No observations');
    expect(errors[0]).toContain("suggest_nonempty_queries");
  });
});

describe("previewRepairMessage", () => {
  it("adds the data URL reminder only when the error carries no targeted fix", () => {
    const untyped = previewRepairMessage("Cannot read properties of undefined");
    const typed = previewRepairMessage('Panel "trade" failed [ERR_EMPTY]: none FIX: call suggest_nonempty_queries');

    // The chat shows a repair as such by this prefix (message-bubble.tsx).
    expect(untyped.startsWith(PREVIEW_REPAIR_PREFIX)).toBe(true);
    expect(untyped).toContain("probe_data_url");
    // The error goes beside the message, for the server to quarantine.
    expect(untyped).not.toContain("Cannot read properties");
    expect(typed).not.toContain("MUST come from probe_data_url");
  });
});

describe("isRenderRejection", () => {
  it("claims the library's drawing failures and leaves other rejections alone", () => {
    expect(isRenderRejection("Error fetching data: 500")).toBe(true);
    expect(isRenderRejection("Cannot read properties of null (reading 'x')")).toBe(true);
    expect(isRenderRejection("Failed to load chunk 42")).toBe(false);
  });
});
