import { Pool } from "pg";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const { rows: demos } = await client.query(
      "SELECT id, name FROM places WHERE is_demo = true ORDER BY id"
    );
    if (demos.length === 0) {
      console.log("No demo kendras found.");
      await client.query("ROLLBACK");
      return;
    }

    const demoIds = demos.map((d) => d.id);

    // 1. Clear all cached stock_answers (including 6h out-of-stock caches) on demo kendras
    const clearedStock = await client.query(
      "DELETE FROM stock_answers WHERE place_id = ANY($1)",
      [demoIds]
    );

    // 2. Expire any lingering active holds on demo kendras and release their prescription_hold_lines
    const releasedLines = await client.query(
      `UPDATE prescription_hold_lines phl
          SET released_at = now()
         FROM holds h
        WHERE h.token = phl.token
          AND h.place_id = ANY($1)
          AND h.status = 'active'
          AND phl.released_at IS NULL`,
      [demoIds]
    );

    const expiredHolds = await client.query(
      `UPDATE holds
          SET status = 'expired'
        WHERE place_id = ANY($1)
          AND status = 'active'`,
      [demoIds]
    );

    // 3. Keep all demo kendras online and accepting searches for the next 12 hours
    await client.query(
      `UPDATE places
          SET accepting_searches_until = now() + interval '12 hours'
        WHERE id = ANY($1)`,
      [demoIds]
    );

    await client.query("COMMIT");

    console.log(
      JSON.stringify(
        {
          ok: true,
          demo_kendras: demos.map((d) => ({ id: d.id, name: d.name })),
          cleared_stock_answers: clearedStock.rowCount,
          released_hold_lines: releasedLines.rowCount,
          expired_active_holds: expiredHolds.rowCount,
          accepting_searches_for: "12 hours",
        },
        null,
        2
      )
    );
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
