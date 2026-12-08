// the collaborator finder from noisedex (src/lib/collaborators.ts and src/lib/artist-credit.ts)
import { getArtistNames, type Release } from "./itunes";
import { nameKey } from "./name-key";

export interface Collaborator {
  name: string;
  artistId?: number;
  releases: number;
}

const creditSeparator = /\s*,\s*|\s+&\s+/;

const isJointCredit = (credit: string) => creditSeparator.test(credit);

const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, "\\$&");

const maskedName = /^\0\d+\0$/;

const featuredCredit = /[([](?:feat\.?|ft\.?|featuring|with)\s+([^)\]]+)[)\]]/gi;

// dj mixes credit everyone they mash together
const djMix = /\(DJ Mix\)|[[(]Mixed[\])]/i;

// itunes lists artists as "A, B & C", so names with an "&" (like "Years & Years") only clash
// with the last pair, where a known name on either side settles it
function splitArtistCredit(credit: string, knownNames: string[] = []) {
  const known = [...new Set(knownNames)].sort((a, b) => b.length - a.length);

  let masked = credit;

  // only whole entries, so a known "Mike" leaves "Like Mike" alone
  known.forEach((name, i) => {
    const entry = new RegExp(`(?<=^|,\\s*|\\s+&\\s+)${escapeRegExp(name)}(?=$|\\s*,|\\s+&\\s)`, "g");
    masked = masked.replace(entry, `\0${i}\0`);
  });

  const segments = masked.split(/\s*,\s*/);
  const lastPair = splitLastPair(segments.pop() ?? "");

  return [...segments, ...lastPair]
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.replace(/\0(\d+)\0/g, (_, i: string) => known[Number(i)]));
}

function splitLastPair(segment: string) {
  const parts = segment.split(/\s+&\s+/);

  if (parts.length <= 2) return parts;
  if (maskedName.test(parts[0])) return [parts[0], parts.slice(1).join(" & ")];
  if (maskedName.test(parts.at(-1)!)) return [parts.slice(0, -1).join(" & "), parts.at(-1)!];

  // cant tell which "&" splits the pair, so take them all
  return parts;
}

// waits for the names of the first credited artists, falls back to a rough split
export async function getCollaborators(
  artist: { artistId: number; artistName: string },
  releases: Release[],
) {
  const names = await getArtistNames(firstCreditedIds(artist, releases)).catch(() => []);
  return findCollaborators(artist, releases, names);
}

// itunes gives an id only to the first artist of a credit. its full name shows which "&"s belong to it
function firstCreditedIds(artist: { artistId: number }, releases: Release[]) {
  const ids = releases
    .filter((release) => release.artistId !== artist.artistId && isJointCredit(release.artistName))
    .map((release) => release.artistId);

  return [...new Set(ids)];
}

function findCollaborators(
  artist: { artistName: string },
  releases: Release[],
  knownNames: string[] = [],
): Collaborator[] {
  const selfKey = nameKey(artist.artistName);

  const found = new Map<string, { name: string; artistId?: number; releases: Set<number> }>();

  const splitCredit = (credit: string) => splitArtistCredit(credit, [artist.artistName, ...knownNames]);

  for (const release of releases) {
    const title = release.trackName ?? release.collectionName;

    if (djMix.test(release.collectionName) || djMix.test(title)) continue;

    const names = splitCredit(release.artistName);
    const firstCreditKey = nameKey(names[0] ?? "");

    for (const [, featured] of title.matchAll(featuredCredit)) {
      names.push(...splitCredit(featured));
    }

    for (const name of names) {
      const key = nameKey(name);
      if (!key || key === selfKey) continue;

      const entry = found.get(key) ?? { name, releases: new Set() };

      if (!entry.artistId && key === firstCreditKey) entry.artistId = release.artistId;

      entry.releases.add(release.collectionId);
      found.set(key, entry);
    }
  }

  return [...found.values()]
    .map(({ name, artistId, releases }) => ({ name, artistId, releases: releases.size }))
    .sort((a, b) => b.releases - a.releases || a.name.localeCompare(b.name));
}
