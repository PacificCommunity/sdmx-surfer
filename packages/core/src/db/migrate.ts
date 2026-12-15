import { processEnvironment } from "../deployment/env";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { databaseChoice } from "../deployment/stack";
import { openDatabase } from "./connection";
import type { DatabaseConnection, SurferDatabase } from "./connection";

// Core ships its sources and its migrations side by side (package.json
// `files`), so the folder is found from this module wherever core is installed.
const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../drizzle", import.meta.url));

const journalSchema = z.object({
  entries: z.array(z.object({ tag: z.string(), when: z.number() })),
});

export interface JournalEntry {
  tag: string;
  /** The migration's timestamp, which drizzle records as created_at when it applies it. */
  when: number;
}

export interface MigrationStatus {
  applied: string[];
  pending: string[];
}

export function migrationJournal(folder: string = MIGRATIONS_FOLDER): JournalEntry[] {
  const raw = readFileSync(folder + "/meta/_journal.json", "utf8");
  return journalSchema.parse(JSON.parse(raw)).entries;
}

/**
 * Which journal entries a database has, given the created_at values in its
 * drizzle.__drizzle_migrations table. Mirrors the migrator's own rule rather
 * than matching entry by entry: drizzle applies exactly the migrations newer
 * than the latest one recorded, so everything up to that one counts as
 * applied, and "pending" is what the next migrateDatabase() will run.
 * created_at is a bigint column, so it may arrive as text.
 */
export function migrationTags(
  journal: readonly JournalEntry[],
  recordedCreatedAt: readonly (number | string)[],
): MigrationStatus {
  const latest = recordedCreatedAt.reduce<number>(
    (max, value) => Math.max(max, Number(value)),
    Number.NEGATIVE_INFINITY,
  );
  const applied: string[] = [];
  const pending: string[] = [];
  for (const entry of journal) {
    (entry.when <= latest ? applied : pending).push(entry.tag);
  }
  return { applied, pending };
}

function connect(): DatabaseConnection {
  const database = databaseChoice(processEnvironment());
  if (database.url === null) {
    throw new Error("No database to migrate: set DATABASE_URL (or POSTGRES_URL_NON_POOLING / POSTGRES_URL)");
  }
  return openDatabase(database.driver, database.url);
}

async function readStatus(db: SurferDatabase): Promise<MigrationStatus> {
  // Before the first migration the bookkeeping table does not exist yet.
  const present = await db.execute<{ present: boolean }>(
    sql`SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS present`,
  );
  if (!present.rows[0]?.present) return migrationTags(migrationJournal(), []);
  const recorded = await db.execute<{ created_at: number | string | null }>(
    sql`SELECT created_at FROM drizzle.__drizzle_migrations`,
  );
  const createdAt = recorded.rows.flatMap((row) => (row.created_at === null ? [] : [row.created_at]));
  return migrationTags(migrationJournal(), createdAt);
}

/** The migrations the deployment's database has and has not had applied, by tag. */
export async function migrationStatus(): Promise<MigrationStatus> {
  const connection = connect();
  try {
    return await readStatus(connection.db);
  } finally {
    await connection.close();
  }
}

/**
 * Apply every pending migration with the driver's own drizzle migrator, and
 * return the tags this run applied (none when the database is up to date).
 */
export async function migrateDatabase(): Promise<string[]> {
  const connection = connect();
  try {
    const before = await readStatus(connection.db);
    if (before.pending.length === 0) return [];
    await connection.migrate(MIGRATIONS_FOLDER);
    const after = await readStatus(connection.db);
    return before.pending.filter((tag) => after.applied.includes(tag));
  } finally {
    await connection.close();
  }
}
