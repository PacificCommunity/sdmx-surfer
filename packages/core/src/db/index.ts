import { processEnvironment } from "../deployment/env";
import { databaseChoice } from "../deployment/stack";
import { openDatabase } from "./connection";

// The driver follows DATABASE_DRIVER, else the URL's host (stack.ts, which
// reads no other service's settings, so a mistake in those cannot stop the
// database): neon-http for Neon, node-postgres (a pg Pool) for any other
// Postgres.
//
// Neon HTTP driver: every query is a stateless HTTPS request to Neon's SQL
// proxy, so there are no long-lived TCP connections to leak. The previous
// @vercel/postgres setup used a pg-style Pool per Fluid Compute instance,
// which, under concurrent autosave load, drove Neon's pooler to 900+ open
// connections and produced 300-second function timeouts on PUTs that were
// waiting for a free connection. The node-postgres pool is for a long-running
// Node server (sizing in ./connection.ts); a serverless host on plain Postgres
// should point the URL at a transaction pooler such as PgBouncer, for the
// same reason.
//
// No transactions, on either driver: drizzle-orm/neon-http does NOT support
// multi-statement transactions, and every query has to run on neon-http. The
// app has zero `db.transaction(...)` call sites today; where atomicity
// matters, a single statement provides it (see rate-limit.ts). If that ever
// stops being enough, switch the affected code paths to
// `drizzle-orm/neon-serverless` (WebSocket-pooled) for just those paths
// rather than regressing the whole module back to a TCP pool on Neon.
//
// Initialization is eager. A Proxy-based lazy wrapper was attempted first to
// let the module import cleanly in test environments, but `@auth/drizzle-adapter`
// calls drizzle's `is(db, PgDatabase)` at module load to pick a dialect, and
// `is()` walks `Object.getPrototypeOf(db).constructor` — a Proxy target of
// `{}` yields `Object`, so the adapter rejects the db with "Unsupported
// database type (object)". Constructing drizzle eagerly preserves the
// prototype chain; both clients are themselves lazy (the `neon()` client
// makes no request and the pg Pool opens no connection until a query actually
// runs), so construction with a placeholder URL at build time is harmless.

const database = databaseChoice(processEnvironment());

export const db = openDatabase(
  database.driver,
  database.url ??
    // Placeholder so module load succeeds during `next build` page-data
    // collection and in test environments. Any real query without a real URL
    // fails at connection time with a clear network error.
    "postgresql://placeholder:placeholder@placeholder.invalid/placeholder",
).db;
