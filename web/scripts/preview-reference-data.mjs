import { access, readFile } from "node:fs/promises";

const reference = new URL("../../davakavach-db/", import.meta.url);
const data = new URL("data/", reference);
const rules = new URL("rules/", reference);

// Run the repository's reference loads in PGlite. The only psql-specific
// command in these scripts is the line-based CSV import via \copy.
async function runSeed(db, script, source) {
  let offset = 0;
  for (const copy of script.matchAll(/^\\copy (.+?) FROM '([^']+)' (.+)$/gmi)) {
    const beforeCopy = script.slice(offset, copy.index).trim();
    if (beforeCopy) await db.exec(beforeCopy);
    const csv = await readFile(new URL(copy[2], source));
    await db.query(`COPY ${copy[1]} FROM '/dev/blob' ${copy[3]}`, [], { blob: new Blob([csv]) });
    offset = copy.index + copy[0].length;
  }
  const rest = script.slice(offset).trim();
  if (rest) await db.exec(rest);
}

export async function loadPreviewReferenceData(db) {
  const read = (path) => readFile(new URL(path, reference), "utf8");
  const importData = await read("sql/002_load.sql");
  let hasBrands = true;
  try {
    await access(new URL("brands_pg.csv", data));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    hasBrands = false;
  }
  await runSeed(db, hasBrands ? importData : importData.slice(importData.indexOf("-- UP only;")), data);
  await db.exec(await read("sql/003_views.sql"));
  await runSeed(db, await read("sql/005_rules.sql"), data);
  await runSeed(db, await read("rules/load_guardrails.sql"), rules);
  await runSeed(db, await read("sql/006_locations.sql"), data);
  await db.exec(await read("sql/007_banned_fdc.sql"));
}
