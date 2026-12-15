import { afterEach, expect, it, vi } from "vitest";
import { NEUTRAL_THEME } from "@sdmx-surfer/core/internal/profile/defaults";
import type { SDMXDashboardConfig } from "@sdmx-surfer/core/dashboard/types";
import { exportToHtmlLive } from "@sdmx-surfer/ui/internal/lib/export-dashboard";

afterEach(() => {
  vi.unstubAllGlobals();
});

// Dashboard text comes from data and the model; a "</script>" in it must not
// end the live export's module script and run what follows.
it("keeps a config containing </script> inside the live export's JSON", async () => {
  let blob: Blob | undefined;
  vi.stubGlobal("URL", {
    createObjectURL: (b: Blob) => {
      blob = b;
      return "blob:export";
    },
    revokeObjectURL: () => {},
  });
  vi.stubGlobal("document", {
    createElement: () => ({ click: () => {} }),
    body: { appendChild: () => {}, removeChild: () => {} },
  });
  const payload = "</script><script>alert(1)</script>";
  const config: SDMXDashboardConfig = {
    id: "d",
    header: { title: { text: payload } },
    rows: [],
  };

  exportToHtmlLive(config, { productName: "Data Surfer", theme: NEUTRAL_THEME });

  const html = await blob!.text();
  expect(html).not.toContain(payload);
  const literal = /const config = ([\s\S]*?);\n {4}try \{/.exec(html)?.[1];
  expect(JSON.parse(literal ?? "null")).toEqual(config);
});
