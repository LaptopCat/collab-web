/// <reference types="@cloudflare/workers-types" />
import { badRequest, chunks, isName, isRecord, isWeight, states, upsertLinks, type State } from "../../server/shared";
import { nameKey } from "../../src/name-key";

interface Env {
  DB: D1Database;
}

interface Credit {
  name: string;
  artistId?: number | null;
}

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const [artists, links] = await env.DB.batch([
    env.DB.prepare("SELECT key, name, artist_id AS artistId, state FROM artists"),
    env.DB.prepare("SELECT a, b, weight FROM links"),
  ]);

  return Response.json({ artists: artists.results, links: links.results });
};

// saves one artist, and when it was expanded, its collaborators and the links to them
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const saved = parse(await request.json().catch(() => undefined));
  if (!saved) return badRequest();

  const { artist, state, collaborators } = saved;
  const key = nameKey(artist.name);
  const others = collaborators.filter((other) => nameKey(other.name) !== key);

  const statements = [upsertArtists(env.DB, [{ ...artist, state }])];

  for (const rows of chunks(others)) {
    statements.push(upsertArtists(env.DB, rows.map((other) => ({ ...other, state: "idle" as const }))));
    statements.push(upsertLinks(env.DB, "links", key, rows.map((row) => ({ name: row.name, weight: row.releases }))));
  }

  await env.DB.batch(statements);

  return new Response(null, { status: 204 });
};

// an existing artist keeps its id, and only moves on from "idle"
function upsertArtists(db: D1Database, rows: (Credit & { state: State })[]) {
  return db
    .prepare(
      `INSERT INTO artists (key, name, artist_id, state) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}
       ON CONFLICT (key) DO UPDATE SET
         artist_id = coalesce(artists.artist_id, excluded.artist_id),
         state = CASE WHEN excluded.state = 'idle' THEN artists.state ELSE excluded.state END`,
    )
    .bind(...rows.flatMap((row) => [nameKey(row.name), row.name, row.artistId ?? null, row.state]));
}

// anyone can post, so only accept the exact shape the app sends
function parse(body: unknown) {
  if (!isRecord(body)) return;

  const { name, artistId, state, collaborators = [] } = body;

  if (!isCredit({ name, artistId }) || !states.has(state)) return;
  if (!Array.isArray(collaborators) || collaborators.length > 2000) return;
  if (!collaborators.every((other) => isCredit(other) && isWeight(other.releases))) return;

  return {
    artist: { name, artistId } as Credit,
    state: state as State,
    collaborators: collaborators as (Credit & { releases: number })[],
  };
}

function isCredit(value: unknown): value is Credit & Record<string, unknown> {
  if (!isRecord(value)) return false;
  const { name, artistId } = value;
  return isName(name) && (artistId == null || (Number.isSafeInteger(artistId) && (artistId as number) > 0));
}
