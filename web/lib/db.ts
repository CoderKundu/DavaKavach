import { neon } from "@neondatabase/serverless";
import { db } from "./store/db";

function localSql(parts: TemplateStringsArray, ...values: unknown[]) {
  const statement = parts.reduce((sql, part, index) => `${sql}$${index}${part}`);
  return db().query(statement, values).then(({ rows }) => rows);
}

export function getSql() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not configured");
  }
  if (["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname)) return localSql;
  return neon(url);
}
