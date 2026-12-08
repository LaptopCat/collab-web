// the one web everyone grows, stored in D1 behind functions/api/web.ts
import type { Collaborator } from "./collaborators";

export type SavedState = "idle" | "expanded" | "empty" | "missing";

export interface SharedWeb {
  artists: { key: string; name: string; artistId: number | null; state: SavedState }[];
  links: { a: string; b: string; weight: number }[];
}

export async function loadWeb() {
  const response = await fetch("/api/web");
  if (!response.ok) throw new Error(`api ${response.status}`);
  return (await response.json()) as SharedWeb;
}

export async function saveArtist(artist: {
  name: string;
  artistId?: number;
  state: SavedState;
  collaborators?: Collaborator[];
}) {
  const response = await fetch("/api/web", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(artist),
  });
  if (!response.ok) throw new Error(`api ${response.status}`);
}
