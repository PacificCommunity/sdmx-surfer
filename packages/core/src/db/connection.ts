import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleNeonHttp } from "drizzle-orm/neon-http";
import { migrate as migrateNeonHttp } from "drizzle-orm/neon-http/migrator";
import { drizzle as drizzleNodePg } from "drizzle-orm/node-postgres";
import { migrate as migrateNodePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { DatabaseDriver } from "../deployment/stack";
import * as schema from "./schema";

// What a raw query (`db.execute`, or a write without RETURNING) resolves to
// under either driver: neon-http's full results and node-postgres's
// QueryResult both carry `rows` and `rowCount`, and nothing else they carry is
// common to both, so code that reads anything more would work on one driver
// only. node-postgres reports a null rowCount for statements that count
// nothing, hence the null.
type SurferQueryResult<TRow> = { rows: TRow[]; rowCount: number | null };

export interface SurferQueryResultHKT extends PgQueryResultHKT {
  type: SurferQueryResult<this["row"]>;
}

/**
 * The app's database, whichever driver serves it. Typed as the drizzle base
 * class both drivers extend, so every caller, and @auth/drizzle-adapter, sees
 * one type, and driver-specific APIs (neon-http's batch, a pool's client) stay
 * out of reach of code that must run on both.
 */
export type SurferDatabase = PgDatabase<SurferQueryResultHKT, typeof schema>;

export interface DatabaseConnection {
  db: SurferDatabase;
  /** Apply the drizzle migrations in `migrationsFolder` with this driver's migrator. */
  migrate(migrationsFolder: string): Promise<void>;
  /** Release the connections, so a command-line process can exit. */
  close(): Promise<void>;
}

// node-postgres's own default, chosen here on purpose rather than inherited.
// Every query the app makes is a single short statement (no transactions, see
// db/index.ts), so ten connections serve far more concurrent requests than
// one Node server sees, and they leave most of a stock Postgres's 100
// max_connections to other replicas, migrations and an operator's psql.
const POOL_MAX = 10;
// A request waiting for a connection fails after this long instead of hanging:
// waiting without limit on a saturated pool is what turned into 300-second
// function timeouts on the old @vercel/postgres pool (see db/index.ts).
const POOL_CONNECTION_TIMEOUT_MS = 10_000;

export function openDatabase(driver: DatabaseDriver, url: string): DatabaseConnection {
  if (driver === "neon-http") {
    const db = drizzleNeonHttp(neon(url), { schema });
    return {
      db,
      migrate: (migrationsFolder) => migrateNeonHttp(db, { migrationsFolder }),
      // Stateless HTTPS requests: nothing is held open.
      close: async () => {},
    };
  }
  // drizzle builds the pg Pool from this config, so the Pool is the one its
  // own types describe, whatever @types/pg copies the install holds.
  const db = drizzleNodePg({
    schema,
    connection: {
      connectionString: url,
      max: POOL_MAX,
      connectionTimeoutMillis: POOL_CONNECTION_TIMEOUT_MS,
      // Idle connections do not keep the process alive. A server stays up on
      // its HTTP listener anyway; a script or `surfer` command that queried
      // through the shared `db` can then exit without closing the pool itself.
      allowExitOnIdle: true,
    },
  });
  const pool = db.$client;
  // An idle connection the server drops (a restart, a failover, an idle
  // timeout on a pooler) surfaces as an 'error' event on the pool, which
  // crashes the process if nothing listens. The pool discards that client and
  // opens a fresh one on the next query, so logging is all there is to do.
  pool.on("error", (err: Error) => {
    console.error("Postgres pool: idle connection lost:", err.message);
  });
  return {
    db,
    migrate: (migrationsFolder) => migrateNodePg(db, { migrationsFolder }),
    close: () => pool.end(),
  };
}
