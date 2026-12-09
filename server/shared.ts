/// <reference types="@cloudflare/workers-types" />
// what the artist and genre APIs have in common
import { nameKey } from "../src/name-key";

export type State = "idle" | "expanded" | "empty" | "missing";

export const states = new Set<unknown>(["idle", "expanded", "empty", "missing"]);

// d1 allows 100 bound values per statement, and these rows have 3 or 4
export function chunks<T>(items: T[], size = 24) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
}

// when a row changed, in ms. taken inside the database, which runs one statement at a time,
// so a write that lands after a read always gets a time at or after that read
export const now = "CAST(unixepoch('subsec') * 1000 AS INTEGER)";

export function upsertLinks(db: D1Database, table: string, key: string, rows: { name: string; weight: number }[]) {
  return db
    .prepare(
      `INSERT INTO ${table} (a, b, weight, updated) VALUES ${rows.map(() => `(?, ?, ?, ${now})`).join(", ")}
       ON CONFLICT (a, b) DO UPDATE SET weight = max(${table}.weight, excluded.weight), updated = excluded.updated`,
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

// the whole web, or with ?since=<version> only the rows that changed from that version on.
// the whole web is big, so the edge keeps it for a minute and the next poll fills in what changed since
export async function getWeb(
  { request, env, waitUntil }: EventContext<{ DB: D1Database }, string, unknown>,
  nodes: { name: string; select: string },
  linkTable: string,
) {
  const url = new URL(request.url);
  const since = Number(url.searchParams.get("since")) || 0;

  if (since) return Response.json(await queryWeb(env.DB, nodes, linkTable, since));

  const key = new Request(url.origin + url.pathname);
  const cached = await caches.default.match(key);
  if (cached) return cached;

  const response = Response.json(await queryWeb(env.DB, nodes, linkTable, 0), {
    headers: { "cache-control": "public, max-age=60" },
  });
  waitUntil(caches.default.put(key, response.clone()));
  return response;
}

// a batch is one transaction, so the version and the rows agree
async function queryWeb(db: D1Database, nodes: { name: string; select: string }, linkTable: string, since: number) {
  const where = since ? " WHERE updated >= ?" : "";
  const bind = (statement: D1PreparedStatement) => (since ? statement.bind(since) : statement);

  const [version, nodeRows, linkRows] = await db.batch<Record<string, unknown>>([
    db.prepare(`SELECT ${now} AS version`),
    bind(db.prepare(nodes.select + where)),
    bind(db.prepare(`SELECT a, b, weight FROM ${linkTable}${where}`)),
  ]);

  return { version: version.results[0].version, [nodes.name]: nodeRows.results, links: linkRows.results };
}
