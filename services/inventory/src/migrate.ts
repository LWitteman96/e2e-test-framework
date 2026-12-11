import { readdir } from "node:fs/promises";
import type { SQL } from "bun";

const folder = `${import.meta.dir}/../migrations`;

export async function migrate(sql: SQL) {
  await sql`CREATE SCHEMA IF NOT EXISTS inventory`;
  await sql`CREATE TABLE IF NOT EXISTS inventory.migrations (name text PRIMARY KEY)`;
  const applied = await sql<{ name: string }[]>`SELECT name FROM inventory.migrations`;
  const done = new Set(applied.map((row) => row.name));

  for (const name of (await readdir(folder)).sort()) {
    if (done.has(name)) continue;
    const migration = await Bun.file(`${folder}/${name}`).text();
    await sql.begin(async (tx) => {
      await tx.unsafe(migration);
      await tx`INSERT INTO inventory.migrations (name) VALUES (${name})`;
    });
  }
}
