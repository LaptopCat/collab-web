/// <reference types="@cloudflare/workers-types" />
import { badRequest, chunks, isName, isRecord, isWeight, states, upsertLinks, type State } from "../../server/shared";
import { nameKey } from "../../src/name-key";

interface Env {
  DB: D1Database;
}

interface Genre {
  name: string;
  color: string;
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const [genres, links] = await env.DB.batch([
    env.DB.prepare("SELECT key, name, color, state FROM genres"),
    env.DB.prepare("SELECT a, b, weight FROM genre_links"),
  ]);

  return Response.json({ genres: genres.results, links: links.results });
};

// saves one genre, and when it was expanded, its related genres and the links to them
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const saved = parse(await request.json().catch(() => undefined));
  if (!saved) return badRequest();

  const { genre, state, related } = saved;
  const key = nameKey(genre.name);
  const others = related.filter((other) => nameKey(other.name) !== key);

  const statements = [upsertGenres(env.DB, [{ ...genre, state }])];

  for (const rows of chunks(others)) {
    statements.push(upsertGenres(env.DB, rows.map((other) => ({ ...other, state: "idle" as const }))));
    statements.push(upsertLinks(env.DB, "genre_links", key, rows));
  }

  await env.DB.batch(statements);

  return new Response(null, { status: 204 });
};

// an existing genre only moves on from "idle"
function upsertGenres(db: D1Database, rows: (Genre & { state: State })[]) {
  return db
    .prepare(
      `INSERT INTO genres (key, name, color, state) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}
       ON CONFLICT (key) DO UPDATE SET
         state = CASE WHEN excluded.state = 'idle' THEN genres.state ELSE excluded.state END`,
    )
    .bind(...rows.flatMap((row) => [nameKey(row.name), row.name, row.color, row.state]));
}

// anyone can post, so only accept the exact shape the app sends
function parse(body: unknown) {
  if (!isRecord(body)) return;

  const { name, color, state, related = [] } = body;

  if (!isGenre({ name, color }) || !states.has(state)) return;
  if (!Array.isArray(related) || related.length > 100) return;
  if (!related.every((other) => isGenre(other) && isWeight(other.weight))) return;

  return {
    genre: { name, color } as Genre,
    state: state as State,
    related: related as (Genre & { weight: number })[],
  };
}

function isGenre(value: unknown): value is Genre & Record<string, unknown> {
  if (!isRecord(value)) return false;
  return isName(value.name) && typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color);
}
