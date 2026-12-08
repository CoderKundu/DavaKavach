import { Pool, type PoolClient } from "pg";

let pool: Pool | undefined;

export function db() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required");
  if (!pool) {
    pool = new Pool({
      connectionString,
      max: 5,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    });
    pool.on("error", (error) => console.error("Idle database connection closed", error.name));
  }
  return pool;
}

export async function transaction<T>(run: (client: PoolClient) => Promise<T>) {
  const client = await db().connect();
  let destroy = false;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      destroy = true;
    }
    throw error;
  } finally {
    client.release(destroy);
  }
}
