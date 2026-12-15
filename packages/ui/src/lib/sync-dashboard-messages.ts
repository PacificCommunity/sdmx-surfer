import type { UIMessage } from "ai";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { getDashboardTitle } from "@sdmx-surfer/core/internal/dashboard/dashboard-text";

function updatedOutput(config: SDMXDashboardConfig) {
  return {
    success: true,
    dashboard: config,
    message: "Dashboard updated. The preview now shows: " + getDashboardTitle(config),
  };
}

/**
 * Writes a dashboard the user chose (a hand edit, an undo or redo) into the
 * conversation, so the messages and the preview agree on the current
 * dashboard: the latest finished update_dashboard call takes it, or, when
 * there is none, an assistant message is added for it.
 */
export function syncDashboardConfigIntoMessages(
  messages: UIMessage[],
  config: SDMXDashboardConfig,
): UIMessage[] {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex--) {
    const message = messages[messageIndex];

    if (message.role !== "assistant") {
      continue;
    }

    let partWasUpdated = false;
    const updatedParts = message.parts.map((part) => {
      const isUpdateDashboard =
        part.type === "tool-update_dashboard" ||
        (part.type === "dynamic-tool" && part.toolName === "update_dashboard");

      if (!isUpdateDashboard || part.state !== "output-available") {
        return part;
      }

      partWasUpdated = true;
      return { ...part, input: { config }, output: updatedOutput(config) };
    });

    if (partWasUpdated) {
      return messages.map((entry, index) =>
        index === messageIndex ? { ...entry, parts: updatedParts } : entry,
      );
    }
  }

  const manualMessageId = "manual-dashboard-" + String(Date.now());

  return [
    ...messages,
    {
      id: manualMessageId,
      role: "assistant",
      parts: [
        {
          type: "tool-update_dashboard",
          toolCallId: manualMessageId,
          state: "output-available",
          input: { config },
          output: updatedOutput(config),
        },
      ],
    },
  ];
}
