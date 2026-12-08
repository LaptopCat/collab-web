import "./style.css";
import { getCollaborators, type Collaborator } from "./collaborators";
import { Graph, type Node } from "./graph";
import { findArtistByName, getReleases, noisedexUrl, searchArtists, type Artist } from "./itunes";
import { lookupNoise, ready as noiseReady } from "./noise-index";
import { createSearch } from "./search";
import { loadWeb, saveArtist, type SavedState, type SharedWeb } from "./shared-web";
import { createWebView } from "./web-view";

const graph = new Graph(lookupNoise);

noiseReady.then(() => graph.recolor());

const web = createWebView({
  graph,
  noun: "artists",
  onTap: expand,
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

createSearch<Artist>({
  search: searchArtists,
  show: (artist) => {
    const noise = lookupNoise(artist.artistId, artist.artistName);
    return { name: artist.artistName, color: noise?.color, meta: noise?.genre ?? artist.primaryGenreName };
  },
  pick: addArtist,
});

function save(node: Node, state: SavedState, collaborators?: Collaborator[]) {
  saveArtist({ name: node.name, artistId: node.artistId, state, collaborators }).catch(() =>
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

// adds what is new in the shared web, and keeps what this tab already has
function merge(shared: SharedWeb) {
  const before = graph.nodes.length;
  const spread = Math.sqrt(shared.artists.length) * 40;

  for (const saved of shared.artists) {
    let node = graph.find(saved.artistId ?? undefined, saved.name);

    if (!node) {
      const [x, y] = nearLinked(shared, saved.key) ?? [(Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread];
      node = graph.addNode({ name: saved.name, artistId: saved.artistId ?? undefined }, x, y);
    }

    if (node.state === "idle") node.state = saved.state;
  }

  for (const link of shared.links) {
    const a = graph.get(link.a);
    const b = graph.get(link.b);
    if (a && b) graph.addLink(a, b, link.weight);
  }

  if (graph.nodes.length > before) graph.commit(before ? 0.3 : 1);
  web.updateChrome();
}

// new artists from other people start next to an artist they link to
function nearLinked(shared: SharedWeb, key: string) {
  for (const { a, b } of shared.links) {
    const other = a === key ? graph.get(b) : b === key ? graph.get(a) : undefined;
    if (other) return [other.x! + Math.random() * 20 - 10, other.y! + Math.random() * 20 - 10];
  }
}

loadWeb()
  .then((shared) => {
    merge(shared);
    if (graph.nodes.length) setTimeout(web.fit, 1500);
  })
  .catch(() => web.showToast("couldnt load the shared web"));

// picks up what other people added
setInterval(() => {
  if (!document.hidden) loadWeb().then(merge, () => {});
}, 20_000);
