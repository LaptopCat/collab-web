// plain itunes calls, ported from noisedex (src/lib/api/platforms/itunes-catalog.ts)

export interface Artist {
  wrapperType: "artist";
  artistId: number;
  artistName: string;
  primaryGenreName?: string;
}

export interface Release {
  wrapperType: "collection" | "track";
  kind?: string;
  artistId: number;
  artistName: string;
  collectionId: number;
  collectionName: string;
  trackName?: string;
  trackCount?: number;
  releaseDate: string;
  collectionExplicitness?: string;
}

const catalogLimit = 200;

// the store of the most preferred language, like "nl" for "nl-NL"
const region = new Intl.Locale(navigator.language).maximize().region;
const country = region && /^[A-Z]{2}$/.test(region) ? region.toLowerCase() : "us";

async function call<T>(path: string, params: Record<string, string | number>) {
  const url = new URL(`https://itunes.apple.com/${path}`);
  for (const [key, value] of Object.entries({ ...params, country })) {
    url.searchParams.set(key, String(value));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`itunes ${response.status}`);
  return ((await response.json()) as { results: T[] }).results;
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export const nameKey = (name: string) => words(name).join(" ");

export async function searchArtists(name: string, limit = 8) {
  const results = await call<Artist>("search", { term: name, entity: "musicArtist", limit: 25 });

  // feature credits get their own same-named artists, itunes ranks the real one first
  const seen = new Set<string>();

  return results
    .filter((artist) => {
      const key = nameKey(artist.artistName);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, limit);
}

// an exact name match, for collaborators itunes gave no id
export async function findArtistByName(name: string) {
  const key = nameKey(name);
  const results = await searchArtists(name, 25);
  return results.find((artist) => nameKey(artist.artistName) === key);
}

// songs (includes features) and albums of one artist
export async function getReleases(artistId: number) {
  const [songs, albums] = await Promise.all([
    call<Artist | Release>("lookup", { id: artistId, entity: "song", limit: catalogLimit }),
    call<Artist | Release>("lookup", { id: artistId, entity: "album", limit: catalogLimit }),
  ]);

  const artist = songs.find((item): item is Artist => item.wrapperType === "artist");

  const tracks = songs.filter(
    (item): item is Release => item.wrapperType === "track" && item.kind === "song",
  );

  const collections = albums.filter((item): item is Release => item.wrapperType === "collection");

  return { artist, releases: [...mergeCatalogEditions(collections), ...tracks] };
}

// one lookup takes a comma separated list of ids
export async function getArtistNames(ids: number[]) {
  const chunks = Array.from({ length: Math.ceil(ids.length / catalogLimit) }, (_, i) =>
    ids.slice(i * catalogLimit, (i + 1) * catalogLimit),
  );

  const responses = await Promise.all(
    chunks.map((chunk) => call<Artist>("lookup", { id: chunk.join(",") })),
  );

  return responses.flatMap((results) =>
    results.filter((artist) => artist.wrapperType === "artist").map((artist) => artist.artistName),
  );
}

// keeps one edition per release: explicit over clean, then the earliest
function mergeCatalogEditions(albums: Release[]) {
  const editions = new Map<string, Release>();
  for (const album of albums) {
    const key = JSON.stringify([album.artistId, album.collectionName.toLowerCase().trim(), album.trackCount]);
    const existing = editions.get(key);
    const isClean = album.collectionExplicitness === "cleaned";
    const existingIsClean = existing?.collectionExplicitness === "cleaned";
    if (
      !existing ||
      (existingIsClean && !isClean) ||
      (isClean === existingIsClean && album.releaseDate < existing.releaseDate)
    ) {
      editions.set(key, album);
    }
  }
  return [...editions.values()];
}

const availableChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function noisedexUrl(id: number) {
  let encoded = "";
  do {
    encoded = availableChars[id % 64] + encoded;
    id = Math.floor(id / 64);
  } while (id > 0);
  return `https://noisedex.com/${encoded}`;
}
