/// <reference types="node" />

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

interface Artist {
  artistName: string;
  itunesId: number | null;
  style: { color: string };
}

const data = join(process.argv[2], "data-min");

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));

// homepage order, so popular genres get small indexes
const genres = read<{ genreName: string }[]>(join(data, "genres.json")).map(
  (genre) => genre.genreName,
);
const genreIndex = new Map(genres.map((name, i) => [name, i]));

// the same as nameKey in src/itunes.ts
const nameKey = (name: string) =>
  (name.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");

const ids: Record<string, string> = {};
const names: Record<string, string> = {};

for (const file of readdirSync(join(data, "genres")).sort()) {
  const page = read<{ genreName: string; artists?: Artist[] }>(
    join(data, "genres", file),
  );
  const gi = genreIndex.get(page.genreName);
  if (gi === undefined) continue;

  page.artists?.forEach((artist, rank) => {
    const entry = `${artist.style.color.slice(1)}${gi}`;

    if (artist.itunesId) {
      ids[artist.itunesId] ??= entry;
    } else if (rank < 8) {
      // big artists that are not mapped to itunes yet still get a color by name
      names[nameKey(artist.artistName)] ??= entry;
    }
  });
}

writeFileSync(
  "public/noise-index.json",
  JSON.stringify({ genres, ids, names }),
);
console.log(
  Object.keys(ids).length,
  "ids,",
  Object.keys(names).length,
  "names",
);
