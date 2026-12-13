import { describe, expect, it } from "vitest";
import { migrationTags } from "@sdmx-surfer/core/internal/db/migrate";

const JOURNAL = [
  { tag: "0000_first", when: 1000 },
  { tag: "0001_second", when: 2000 },
  { tag: "0002_third", when: 3000 },
];

describe("migrationTags", () => {
  it("has everything pending on a database drizzle has never migrated", () => {
    expect(migrationTags(JOURNAL, [])).toEqual({
      applied: [],
      pending: ["0000_first", "0001_second", "0002_third"],
    });
  });

  it("reads bigint created_at values that arrive as text", () => {
    expect(migrationTags(JOURNAL, ["1000", "2000"])).toEqual({
      applied: ["0000_first", "0001_second"],
      pending: ["0002_third"],
    });
  });

  // drizzle's migrator runs only what is newer than the latest record, so an
  // older migration missing from the table is not one it would apply.
  it("follows the migrator: everything up to the latest record counts as applied", () => {
    expect(migrationTags(JOURNAL, [2000])).toEqual({
      applied: ["0000_first", "0001_second"],
      pending: ["0002_third"],
    });
  });

  it("has nothing pending on a database ahead of this code", () => {
    expect(migrationTags(JOURNAL, [1000, 2000, 3000, 4000])).toEqual({
      applied: ["0000_first", "0001_second", "0002_third"],
      pending: [],
    });
  });
});
