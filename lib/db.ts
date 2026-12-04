import { Pool, type QueryResultRow } from "pg";
import { positiveInteger } from "./env";

type PostgresManager = ReturnType<typeof createPostgres>;
const globalForDb = globalThis as typeof globalThis & {
  shortlyPostgres?: PostgresManager;
};

function createPostgres() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    statement_timeout: positiveInteger("POSTGRES_QUERY_TIMEOUT_MS", 10_000),
    connectionTimeoutMillis: positiveInteger("POSTGRES_WAIT_TIMEOUT_MS", 5_000),
    max: positiveInteger("POSTGRES_MAX_CLIENTS", 10),
  });

  pool.on("error", (error) => {
    console.error("Unexpected error on an idle PostgreSQL client", error);
  });

  function execute<Row extends QueryResultRow>(sql: string, values?: unknown[]) {
    return pool.query<Row>(sql, values);
  }

  async function transaction<Result>(
    run: (client: { execute: typeof execute }) => Promise<Result>,
  ): Promise<Result> {
    const client = await pool.connect();
    let discardClient = false;

    try {
      await client.query("BEGIN");
      const result = await run({
        execute: <Row extends QueryResultRow>(sql: string, values?: unknown[]) =>
          client.query<Row>(sql, values),
      });
      const commit = await client.query("COMMIT");
      if (commit.command !== "COMMIT") {
        throw new Error("PostgreSQL transaction was rolled back");
      }
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch {
        discardClient = true;
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  }

  return { execute, transaction };
}

export function getPostgres() {
  return (globalForDb.shortlyPostgres ??= createPostgres());
}
