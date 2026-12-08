import "./style.css";
import { getCollaborators, type Collaborator } from "./collaborators";
import { Graph, type Node } from "./graph";
import { findArtistByName, getReleases, noisedexUrl, searchArtists, type Artist } from "./itunes";
import { lookupNoise, ready as noiseReady } from "./noise-index";
import { createPath } from "./path";
import { createSearch } from "./search";
import { save as saveShared, sync, type SavedState } from "./shared-web";
import { createWebView } from "./web-view";

const graph = new Graph(lookupNoise);

noiseReady.then(() => graph.recolor());

const web = createWebView({
  graph,
  noun: "artists",
  onTap: (node) => path.tap(node) || expand(node),
  describe: (node) => {
    const degree = graph.degree(node);

    const status = {
      idle: "tap or click to show collaborators",
      loading: "finding collaborators…",
      expanded: `${degree} connection${degree === 1 ? "" : "s"}`,
      empty: "no collaborators found",
      missing: "not found on itunes",
    }[node.state];

    return {
      status,
      link: node.artistId ? { href: noisedexUrl(node.artistId), text: "open in noisedex ↗" } : undefined,
    };
  },
});

const path = createPath(graph, web);

createSearch<Artist>({
  search: searchArtists,
  show: (artist) => {
    const noise = lookupNoise(artist.artistId, artist.artistName);
    return { name: artist.artistName, color: noise?.color, meta: noise?.genre ?? artist.primaryGenreName };
  },
  pick: addArtist,
});

function save(node: Node, state: SavedState, collaborators?: Collaborator[]) {
  saveShared("/api/web", { name: node.name, artistId: node.artistId, state, collaborators }).catch(() =>
    web.showToast("couldnt save to the shared web"),
  );
}

async function expand(node: Node) {
  if (node.state !== "idle") return;

  node.state = "loading";
  web.updateChrome();

  try {
    if (!node.artistId) {
      const artist = await findArtistByName(node.name);

      if (!artist) {
        node.state = "missing";
        save(node, "missing");
        web.showToast(`couldnt find ${node.name} on itunes`);
        return;
      }

      graph.setId(node, artist.artistId);
    }

    const { artist, releases } = await getReleases(node.artistId!);

    const collaborators = await getCollaborators(
      { artistId: node.artistId!, artistName: artist?.artistName ?? node.name },
      releases,
    );

    if (!collaborators.length) {
      node.state = "empty";
      save(node, "empty");
      web.showToast(`no collaborators found for ${node.name}`);
      return;
    }

    node.state = "expanded";
    graph.grow(node, collaborators.map((collaborator) => ({ ...collaborator, weight: collaborator.releases })));
    save(node, "expanded", collaborators);
  } catch {
    node.state = "idle";
    web.showToast("itunes didnt answer, try again");
  } finally {
    web.updateChrome();
  }
}

function addArtist(artist: Artist) {
  const existing = graph.find(artist.artistId, artist.artistName);
  if (existing) return web.focusOn(existing);

  const [x, y] = web.freeSpot();
  const node = graph.addNode({ name: artist.artistName, artistId: artist.artistId }, x, y);
  graph.commit(0.3);
  save(node, "idle");
  web.focusOn(node);
}

interface SavedArtists {
  artists: { key: string; name: string; artistId: number | null; state: SavedState }[];
  links: { a: string; b: string; weight: number }[];
}

sync<SavedArtists>(
  "/api/web",
  ({ artists, links }) => ({
    nodes: artists.map((artist) => ({ ...artist, artistId: artist.artistId ?? undefined })),
    links,
  }),
  graph,
  web,
);
