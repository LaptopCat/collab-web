/// <reference types="node" />
// writes the full genre web, every genre expanded, as D1 batch files from a local everynoise-json checkout
// usage: node scripts/load-genres.ts ~/ghq/github.com/tijnjh/everynoise-json <out dir>
// then run each file with: cf d1 query <database id> --batch @<file>
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameKey } from "../src/name-key.ts";

interface Genre {
  genreName: string;
  style: { color: string };
}

const [root, out] = process.argv.slice(2);
const data = join(root, "data-min");

const read = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8"));

const genres = new Map<string, { name: string; color: string; state: string }>();
const links = new Map<string, { a: string; b: string; weight: number }>();

for (const file of readdirSync(join(data, "genres"))) {
  const page = read<Genre & { relatedGenres?: Genre[] }>(join(data, "genres", file));
  const key = nameKey(page.genreName);
  const related = page.relatedGenres ?? [];

  genres.set(key, { name: page.genreName, color: page.style.color, state: related.length ? "expanded" : "empty" });

  related.forEach((other, i) => {
    const otherKey = nameKey(other.genreName);
    if (otherKey === key) return;

    if (!genres.has(otherKey)) genres.set(otherKey, { name: other.genreName, color: other.style.color, state: "idle" });

    // the same weights as the genre page gives
    const weight = Math.max(1, Math.round(10 / (1 + i / 3)));
    const [a, b] = [key, otherKey].sort();
    const existing = links.get(`${a}\0${b}`);
    if (!existing || existing.weight < weight) links.set(`${a}\0${b}`, { a, b, weight });
  });
}

// d1 allows 100 bound values per statement
const statements = [
  ...rows(
    [...genres].map(([key, genre]) => [key, genre.name, genre.color, genre.state]),
    "INSERT INTO genres (key, name, color, state) VALUES",
    "ON CONFLICT (key) DO UPDATE SET state = CASE WHEN excluded.state = 'idle' THEN genres.state ELSE excluded.state END",
  ),
  ...rows(
    [...links.values()].map((link) => [link.a, link.b, link.weight]),
    "INSERT INTO genre_links (a, b, weight) VALUES",
    "ON CONFLICT (a, b) DO UPDATE SET weight = max(genre_links.weight, excluded.weight)",
  ),
];

function rows(values: (string | number)[][], insert: string, conflict: string) {
  const perStatement = Math.floor(100 / values[0].length);

  return Array.from({ length: Math.ceil(values.length / perStatement) }, (_, i) => {
    const chunk = values.slice(i * perStatement, (i + 1) * perStatement);
    const placeholders = chunk.map((row) => `(${row.map(() => "?").join(", ")})`).join(", ");
    return { sql: `${insert} ${placeholders} ${conflict}`, params: chunk.flat().map(String) };
  });
}

mkdirSync(out, { recursive: true });

const perFile = 200;

for (let i = 0; i * perFile < statements.length; i++) {
  writeFileSync(join(out, `batch-${String(i).padStart(3, "0")}.json`), JSON.stringify(statements.slice(i * perFile, (i + 1) * perFile)));
}

console.log(genres.size, "genres,", links.size, "links,", statements.length, "statements");
