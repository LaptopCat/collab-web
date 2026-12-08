// colors and genres from everynoise-json, built by scripts/build-index.py
import { nameKey } from "./name-key";

interface Index {
  genres: string[];
  ids: Record<string, string>;
  names: Record<string, string>;
}

export interface Noise {
  color: string;
  genre?: string;
}

let index: Index | undefined;

export const ready = fetch(`${import.meta.env.BASE_URL}noise-index.json`)
  .then((response) => response.json() as Promise<Index>)
  .then((data) => {
    index = data;
  })
  .catch(() => {});

export function lookupNoise(artistId: number | undefined, name: string): Noise | undefined {
  if (!index) return;

  const entry = (artistId && index.ids[artistId]) || index.names[nameKey(name)];
  if (!entry) return;

  return { color: `#${entry.slice(0, 6)}`, genre: index.genres[Number(entry.slice(6))] };
}
