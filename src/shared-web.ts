// the shared webs everyone grows, stored in D1 behind functions/api
import type { Graph } from "./graph";
import type { Noise } from "./noise-index";

export type SavedState = "idle" | "expanded" | "empty" | "missing";

export interface SharedWeb {
  nodes: { key: string; name: string; artistId?: number; noise?: Noise; state: SavedState }[];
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

// loads the shared web now and every 20 seconds after, and adds what is new to the graph
export function sync<T>(
  path: string,
  toWeb: (data: T) => SharedWeb,
  graph: Graph,
  view: { showToast(message: string): void; updateChrome(): void; fit(): void },
) {
  const load = async () => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`api ${response.status}`);
    merge(graph, toWeb((await response.json()) as T));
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
  const before = graph.nodes.length;
  const spread = Math.sqrt(web.nodes.length) * 40;

  for (const saved of web.nodes) {
    let node = graph.find(saved.artistId, saved.name);

    if (!node) {
      const [x, y] = nearLinked(graph, web, saved.key) ?? [(Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread];
      node = graph.addNode(saved, x, y);
    }

    if (node.state === "idle") node.state = saved.state;
  }

  for (const link of web.links) {
    const a = graph.get(link.a);
    const b = graph.get(link.b);
    if (a && b) graph.addLink(a, b, link.weight);
  }

  if (graph.nodes.length > before) graph.commit(before ? 0.3 : 1);
}

// new nodes from other people start next to a node they link to
function nearLinked(graph: Graph, web: SharedWeb, key: string): [number, number] | undefined {
  for (const { a, b } of web.links) {
    const other = a === key ? graph.get(b) : b === key ? graph.get(a) : undefined;
    if (other) return [other.x! + Math.random() * 20 - 10, other.y! + Math.random() * 20 - 10];
  }
}
