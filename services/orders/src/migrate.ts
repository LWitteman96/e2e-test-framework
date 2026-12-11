import type { SQL } from "bun";
import { readdir } from "node:fs/promises";

const folder = `${import.meta.dir}/../migrations`;

/** Runs the migration files that haven't run yet, in order. */
export async function migrate(sql: SQL) {
  await sql`CREATE SCHEMA IF NOT EXISTS orders`;
  await sql`CREATE TABLE IF NOT EXISTS orders.migrations (name text PRIMARY KEY)`;
  const done: { name: string }[] = await sql`SELECT name FROM orders.migrations`;

  for (const name of (await readdir(folder)).sort()) {
    if (done.some((migration) => migration.name === name)) continue;
    const statements = await Bun.file(`${folder}/${name}`).text();
    await sql.begin(async (tx) => {
      await tx.unsafe(statements);
      await tx`INSERT INTO orders.migrations (name) VALUES (${name})`;
    });
  }
}
