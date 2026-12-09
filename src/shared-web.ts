// the shared webs everyone grows, stored in D1 behind functions/api
import type { Graph } from "./graph";
import type { Noise } from "./noise-index";

export type SavedState = "idle" | "expanded" | "empty" | "missing";

export interface SharedWeb {
  // x and y when the node has a known place, like a genre on the everynoise map
  nodes: { key: string; name: string; artistId?: number; noise?: Noise; state: SavedState; x?: number; y?: number }[];
  links: { a: string; b: string; weight: number }[];
}

export async function save(path: string, body: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`api ${response.status}`);
}

// loads the whole shared web now, then every 20 seconds only what changed since, and adds what is new to the graph
export function sync<T>(
  path: string,
  toWeb: (data: T) => SharedWeb | Promise<SharedWeb>,
  graph: Graph,
  view: { showToast(message: string): void; updateChrome(): void; fit(): void },
) {
  let version = 0;

  const load = async () => {
    const response = await fetch(version ? `${path}?since=${version}` : path);
    if (!response.ok) throw new Error(`api ${response.status}`);
    const data = (await response.json()) as T & { version?: number };
    merge(graph, await toWeb(data));
    version = data.version ?? 0;
    view.updateChrome();
  };

  load()
    .then(() => graph.nodes.length && setTimeout(view.fit, 1500))
    .catch(() => view.showToast("couldnt load the shared web"));

  setInterval(() => {
    if (!document.hidden) load().catch(() => {});
  }, 20_000);
}

// keeps what this tab already has
function merge(graph: Graph, web: SharedWeb) {
  const before = { nodes: graph.nodes.length, links: graph.links.length };
  const spread = Math.sqrt(web.nodes.length) * 40;
  const linked = linkedKeys(web);

  for (const saved of web.nodes) {
    let node = graph.find(saved.artistId, saved.name);

    if (!node) {
      const [x, y] =
        saved.x === undefined
          ? (nearLinked(graph, linked.get(saved.key)) ?? [(Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread])
          : [saved.x, saved.y!];
      node = graph.addNode(saved, x, y);
    }

    if (node.state === "idle") node.state = saved.state;
  }

  for (const link of web.links) {
    const a = graph.get(link.a);
    const b = graph.get(link.b);
    if (a && b) graph.addLink(a, b, link.weight);
  }

  // nodes that start in their known place only need a nudge, random ones need a full layout
  const placed = web.nodes.some((node) => node.x !== undefined);
  const grew = graph.nodes.length > before.nodes || graph.links.length > before.links;
  if (grew) graph.commit(before.nodes ? 0.3 : placed ? 0.1 : 1);
}

// the keys each key links to, so placing a node does not scan every link
function linkedKeys(web: SharedWeb) {
  const linked = new Map<string, string[]>();

  for (const { a, b } of web.links) {
    (linked.get(a) ?? linked.set(a, []).get(a)!).push(b);
    (linked.get(b) ?? linked.set(b, []).get(b)!).push(a);
  }

  return linked;
}

// new nodes from other people start next to a node they link to
function nearLinked(graph: Graph, keys: string[] = []): [number, number] | undefined {
  for (const key of keys) {
    const other = graph.get(key);
    if (other) return [other.x! + Math.random() * 20 - 10, other.y! + Math.random() * 20 - 10];
  }
}
