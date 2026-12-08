import "./style.css";
import { Graph, type Node } from "./graph";
import { nameKey } from "./name-key";
import { createPath } from "./path";
import { createSearch } from "./search";
import { save as saveShared, sync, type SavedState } from "./shared-web";
import { createWebView } from "./web-view";

// fetched on the fly from everynoise-json, pinned so jsdelivr caches it
const dataCommit = "1cdc2223df42c5749e303b336f942f2c8dab6ab9";
const data = `https://cdn.jsdelivr.net/gh/tijnjh/everynoise-json@${dataCommit}/data-min`;

interface Genre {
  genreName: string;
  style: { color: string };
  positioning?: { top: number; left: number };
}

// undefined when everynoise has no such file
async function fetchJson<T>(path: string) {
  const response = await fetch(`${data}${path}`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`everynoise ${response.status}`);
  return (await response.json()) as T;
}

// "21st century classical" → "21stcenturyclassical", like genreNameToSlug in everynoise-json
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");

// homepage order, so popular genres come first
const allGenres = fetchJson<Genre[]>("/genres.json").then((genres) => genres ?? []);

// where each genre sits on the everynoise map. the map is 15 times taller than wide, so it is stretched into
// a square about 6000 wide, which keeps every genre near the genres it sits near on everynoise
async function mapPlaces() {
  const genres = await allGenres.catch(() => []);
  const places = new Map<string, { x: number; y: number }>();

  for (const genre of genres) {
    if (!genre.positioning) continue;
    const { left, top } = genre.positioning;
    places.set(nameKey(genre.genreName), { x: (left - 750) * 4, y: (top - 11300) * 0.265 });
  }

  return places;
}

// genres have no artist ids, their color comes with them
const graph = new Graph(() => undefined);

const web = createWebView({
  graph,
  noun: "genres",
  onTap: (node) => path.tap(node) || expand(node),
  describe: (node) => {
    const degree = graph.degree(node);

    const status = {
      idle: "tap or click to show related genres",
      loading: "finding related genres…",
      expanded: `${degree} connection${degree === 1 ? "" : "s"}`,
      empty: "no related genres",
      missing: "not on everynoise",
    }[node.state];

    return { status, link: { href: `https://noisedex.com/genre/${slug(node.name)}`, text: "open in noisedex ↗" } };
  },
});

const path = createPath(graph, web);

createSearch<Genre>({
  search: async (term) => {
    const key = nameKey(term);
    const matches = (await allGenres).filter((genre) => nameKey(genre.genreName).includes(key));

    // exact first, then names that start with the term
    const rank = (genre: Genre) => {
      const name = nameKey(genre.genreName);
      return name === key ? 0 : name.startsWith(key) ? 1 : 2;
    };

    return matches.sort((a, b) => rank(a) - rank(b)).slice(0, 8);
  },
  show: (genre) => ({ name: genre.genreName, color: genre.style.color }),
  pick: addGenre,
});

allGenres.catch(() => web.showToast("couldnt load the genre list"));

async function expand(node: Node) {
  if (node.state !== "idle") return;

  node.state = "loading";
  web.updateChrome();

  try {
    const page = await fetchJson<{ relatedGenres?: Genre[] }>(`/genres/${slug(node.name)}.json`);

    if (!page) {
      node.state = "missing";
      save(node, "missing");
      return;
    }

    const related = page.relatedGenres ?? [];

    if (!related.length) {
      node.state = "empty";
      save(node, "empty");
      web.showToast(`no related genres for ${node.name}`);
      return;
    }

    node.state = "expanded";

    // everynoise lists the closest genres first, so they get the strongest links
    const others = related.map((genre, i) => ({
      name: genre.genreName,
      color: genre.style.color,
      weight: Math.max(1, Math.round(10 / (1 + i / 3))),
    }));

    graph.grow(node, others.map((other) => ({ ...other, noise: { color: other.color } })));
    save(node, "expanded", others);
  } catch {
    node.state = "idle";
    web.showToast("everynoise data didnt load, try again");
  } finally {
    web.updateChrome();
  }
}

function addGenre(genre: Genre) {
  const existing = graph.find(undefined, genre.genreName);
  if (existing) return web.focusOn(existing);

  const [x, y] = web.freeSpot();
  const node = graph.addNode({ name: genre.genreName, noise: { color: genre.style.color } }, x, y);
  graph.commit(0.3);
  save(node, "idle");
  web.focusOn(node);
}

function save(node: Node, state: SavedState, related?: { name: string; color: string; weight: number }[]) {
  saveShared("/api/genres", { name: node.name, color: node.color, state, related }).catch(() =>
    web.showToast("couldnt save to the shared web"),
  );
}

interface SavedGenres {
  genres: { key: string; name: string; color: string; state: SavedState }[];
  links: { a: string; b: string; weight: number }[];
}

sync<SavedGenres>(
  "/api/genres",
  async ({ genres, links }) => {
    // a small web reads better grown by the physics than spread over the whole map
    const places = genres.length > 500 ? await mapPlaces() : new Map();
    return {
      nodes: genres.map((genre) => ({ ...genre, noise: { color: genre.color }, ...places.get(genre.key) })),
      links,
    };
  },
  graph,
  web,
);
