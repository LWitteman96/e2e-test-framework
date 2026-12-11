import { readdir } from "node:fs/promises";
import type { SQL } from "bun";

const folder = `${import.meta.dir}/../migrations`;

export async function migrate(sql: SQL) {
  await sql`CREATE SCHEMA IF NOT EXISTS catalog`;
  await sql`CREATE TABLE IF NOT EXISTS catalog.migrations (name text PRIMARY KEY)`;
  const applied = await sql`SELECT name FROM catalog.migrations`;
  const done = new Set(applied.map((row: { name: string }) => row.name));

  for (const name of (await readdir(folder)).sort()) {
    if (done.has(name)) continue;
    await sql.begin(async (tx) => {
      await tx.file(`${folder}/${name}`);
      await tx`INSERT INTO catalog.migrations (name) VALUES (${name})`;
    });
    console.log(`Applied migration ${name}`);
  }
}
