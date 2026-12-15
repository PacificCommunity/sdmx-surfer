import { describe, it, expect } from "vitest";
import { decide } from "@sdmx-surfer/country-snapshots/chart-type-rules";

describe("decide()", () => {
  it("0 → empty", () => expect(decide(0)).toBe("empty"));
  it("1 → bar", () => expect(decide(1)).toBe("bar"));
  it("2 → bar", () => expect(decide(2)).toBe("bar"));
  it("3 → line", () => expect(decide(3)).toBe("line"));
  it("100 → line", () => expect(decide(100)).toBe("line"));
});
