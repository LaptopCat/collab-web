/// <reference types="@cloudflare/workers-types" />
import { nameKey } from "../../src/name-key";

interface Env {
  DB: D1Database;
}

type State = "idle" | "expanded" | "empty" | "missing";

interface Credit {
  name: string;
  artistId?: number | null;
}

const states = new Set<unknown>(["idle", "expanded", "empty", "missing"]);

// d1 allows 100 bound values per statement, and these rows have 3 or 4
const rowsPerInsert = 24;

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const [artists, links] = await env.DB.batch([
    env.DB.prepare("SELECT key, name, artist_id AS artistId, state FROM artists"),
    env.DB.prepare("SELECT a, b, weight FROM links"),
  ]);

  return Response.json({ artists: artists.results, links: links.results });
};

// saves one artist, and when it was expanded, its collaborators and the links to them
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body = await request.json().catch(() => undefined);
  const saved = parse(body);

  if (!saved) return new Response("bad request", { status: 400 });

  const { artist, state, collaborators } = saved;
  const key = nameKey(artist.name);
  const others = collaborators.filter((other) => nameKey(other.name) !== key);

  const statements = [upsertArtists(env.DB, [{ ...artist, state }])];

  for (const rows of chunks(others)) {
    statements.push(upsertArtists(env.DB, rows.map((other) => ({ ...other, state: "idle" as const }))));
    statements.push(upsertLinks(env.DB, key, rows));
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

function upsertLinks(db: D1Database, key: string, rows: (Credit & { releases: number })[]) {
  return db
    .prepare(
      `INSERT INTO links (a, b, weight) VALUES ${rows.map(() => "(?, ?, ?)").join(", ")}
       ON CONFLICT (a, b) DO UPDATE SET weight = max(links.weight, excluded.weight)`,
    )
    .bind(
      ...rows.flatMap((row) => {
        const [a, b] = [key, nameKey(row.name)].sort();
        return [a, b, row.releases];
      }),
    );
}

function chunks<T>(items: T[]) {
  return Array.from({ length: Math.ceil(items.length / rowsPerInsert) }, (_, i) =>
    items.slice(i * rowsPerInsert, (i + 1) * rowsPerInsert),
  );
}

// anyone can post, so only accept the exact shape the app sends
function parse(body: unknown) {
  if (typeof body !== "object" || body === null) return;

  const { name, artistId, state, collaborators = [] } = body as Record<string, unknown>;

  if (!isCredit({ name, artistId }) || !states.has(state)) return;
  if (!Array.isArray(collaborators) || collaborators.length > 2000) return;
  if (!collaborators.every((other) => isCredit(other) && isReleases(other.releases))) return;

  return {
    artist: { name, artistId } as Credit,
    state: state as State,
    collaborators: collaborators as (Credit & { releases: number })[],
  };
}

function isCredit(value: unknown): value is Credit & Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const { name, artistId } = value as Record<string, unknown>;

  return (
    typeof name === "string" &&
    name.length <= 200 &&
    nameKey(name) !== "" &&
    (artistId == null || (Number.isSafeInteger(artistId) && (artistId as number) > 0))
  );
}

const isReleases = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) < 100_000;
