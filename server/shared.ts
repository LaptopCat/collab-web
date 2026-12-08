/// <reference types="@cloudflare/workers-types" />
// what the artist and genre APIs have in common
import { nameKey } from "../src/name-key";

export type State = "idle" | "expanded" | "empty" | "missing";

export const states = new Set<unknown>(["idle", "expanded", "empty", "missing"]);

// d1 allows 100 bound values per statement, and these rows have 3 or 4
export function chunks<T>(items: T[], size = 24) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

export function upsertLinks(db: D1Database, table: string, key: string, rows: { name: string; weight: number }[]) {
  return db
    .prepare(
      `INSERT INTO ${table} (a, b, weight) VALUES ${rows.map(() => "(?, ?, ?)").join(", ")}
       ON CONFLICT (a, b) DO UPDATE SET weight = max(${table}.weight, excluded.weight)`,
    )
    .bind(
      ...rows.flatMap((row) => {
        const [a, b] = [key, nameKey(row.name)].sort();
        return [a, b, row.weight];
      }),
    );
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const isName = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 200 && nameKey(value) !== "";

export const isWeight = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) > 0 && (value as number) < 100_000;

export const badRequest = () => new Response("bad request", { status: 400 });
