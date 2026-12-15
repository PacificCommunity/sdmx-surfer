import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect, type PgTable } from "drizzle-orm/pg-core";

// A stand-in for the app's Drizzle `db` that records every statement, in
// order, with its WHERE kept as SQL, so a test can render the query the code
// really built (renderSql) instead of trusting a mock that ignores it. Load it
// inside the vi.mock factory, which runs before the file's static imports:
//
//   const mock = vi.hoisted(() => ({ queries: [] as RecordedQuery[] }));
//   vi.mock("@sdmx-surfer/core/internal/db", async () => {
//     const { recordingDb } = await import("./helpers/recording-db");
//     return { db: recordingDb(mock.queries, (query) => ...) };
//   });

export interface RecordedQuery {
  op: "select" | "insert" | "update" | "delete";
  table: string;
  /** "<op> <table>", plus " set <columns>" for an update. */
  label: string;
  /** The columns a select names; undefined for `select()`. */
  columns?: string[];
  where?: SQL;
  set?: Record<string, unknown>;
  values?: Record<string, unknown>;
}

/**
 * The rows a statement yields, asked when it runs (so a select sees its
 * WHERE): a select resolves to them, `.returning()` too, and an awaited write
 * to `{ rowCount: rows.length }`. Throwing fails the statement.
 */
export type Answer = (query: RecordedQuery) => unknown[];

export function recordingDb(queries: RecordedQuery[], answer: Answer = () => []) {
  function record(query: Omit<RecordedQuery, "label">): RecordedQuery {
    const label = query.op + " " + query.table + (query.set ? " set " + Object.keys(query.set).join(",") : "");
    const recorded = { ...query, label };
    queries.push(recorded);
    return recorded;
  }

  function write(query: RecordedQuery) {
    let rows: Promise<unknown[]> | undefined;
    const run = () => (rows ??= Promise.resolve().then(() => answer(query)));
    const statement = {
      returning: () => run(),
      onConflictDoNothing: () => statement,
      onConflictDoUpdate: () => statement,
      then: <T, E = never>(
        resolve?: (value: { rowCount: number }) => T | PromiseLike<T>,
        reject?: (reason: unknown) => E | PromiseLike<E>,
      ) => run().then((result) => ({ rowCount: result.length })).then(resolve, reject),
    };
    return statement;
  }

  return {
    select: (columns?: Record<string, unknown>) => ({
      from: (table: PgTable) => {
        const query = record({ op: "select", table: getTableName(table), columns: columns && Object.keys(columns) });
        const run = () => Promise.resolve().then(() => answer(query));
        const chain = {
          where: (where: SQL) => {
            query.where = where;
            return chain;
          },
          orderBy: () => chain,
          limit: () => run(),
          then: <T, E = never>(
            resolve?: (value: unknown[]) => T | PromiseLike<T>,
            reject?: (reason: unknown) => E | PromiseLike<E>,
          ) => run().then(resolve, reject),
        };
        return chain;
      },
    }),
    insert: (table: PgTable) => ({
      values: (values: Record<string, unknown>) => write(record({ op: "insert", table: getTableName(table), values })),
    }),
    update: (table: PgTable) => ({
      set: (set: Record<string, unknown>) => ({
        where: (where: SQL) => write(record({ op: "update", table: getTableName(table), set, where })),
      }),
    }),
    delete: (table: PgTable) => ({
      where: (where: SQL) => write(record({ op: "delete", table: getTableName(table), where })),
    }),
  };
}

const dialect = new PgDialect();

/** A recorded WHERE as Postgres receives it: the SQL text and its parameters. */
export function renderSql(where: SQL | undefined): { sql: string; params: unknown[] } {
  if (!where) throw new Error("the statement has no WHERE");
  const { sql, params } = dialect.sqlToQuery(where);
  return { sql, params };
}
