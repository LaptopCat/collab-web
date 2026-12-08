import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { nameKey } from "./itunes";
import { lookupNoise, type Noise } from "./noise-index";

type NodeState = "idle" | "loading" | "expanded" | "empty" | "missing";

export interface Node extends SimulationNodeDatum {
  key: string;
  name: string;
  artistId?: number;
  state: NodeState;
  noise?: Noise;
  color: string;
  r: number;
  appear: number;
  focus: number;
  spin: number;
}

export interface Link extends SimulationLinkDatum<Node> {
  source: Node;
  target: Node;
  weight: number;
  appear: number;
}

const neutral = "#8b8b96";

export class Graph {
  nodes: Node[] = [];
  links: Link[] = [];

  private byKey = new Map<string, Node>();
  private byId = new Map<number, Node>();
  neighbors = new Map<Node, Set<Node>>();

  sim = forceSimulation<Node, Link>()
    .velocityDecay(0.32)
    .alphaDecay(0.012)
    .alphaMin(0.002)
    .force(
      "link",
      forceLink<Node, Link>()
        .distance((l) => 70 + targetRadius(l.source, this) + targetRadius(l.target, this) + 60 / Math.sqrt(l.weight))
        .strength((l) => 0.7 / Math.min(this.degree(l.source), this.degree(l.target))),
    )
    .force(
      "charge",
      forceManyBody<Node>()
        .strength((n) => (n.state === "expanded" ? -600 : -220))
        .distanceMax(700)
        .theta(0.9),
    )
    .force("collide", forceCollide<Node>((n) => n.r + 6).strength(0.6))
    .force("x", forceX<Node>(0).strength(0.012))
    .force("y", forceY<Node>(0).strength(0.012))
    .stop();

  degree(node: Node) {
    return this.neighbors.get(node)?.size ?? 0;
  }

  find(artistId: number | undefined, name: string) {
    return (artistId && this.byId.get(artistId)) || this.byKey.get(nameKey(name));
  }

  // reuses an existing node when the artist is already on the canvas
  addNode(artist: { name: string; artistId?: number }, x: number, y: number, vx = 0, vy = 0) {
    const existing = this.find(artist.artistId, artist.name);

    if (existing) {
      if (!existing.artistId && artist.artistId) this.setId(existing, artist.artistId);
      return existing;
    }

    const node: Node = {
      key: nameKey(artist.name),
      name: artist.name,
      artistId: artist.artistId,
      state: "idle",
      color: neutral,
      x,
      y,
      vx,
      vy,
      r: 0,
      appear: 0,
      focus: 1,
      spin: Math.random() * Math.PI * 2,
    };

    this.nodes.push(node);
    this.byKey.set(node.key, node);
    if (node.artistId) this.byId.set(node.artistId, node);
    this.neighbors.set(node, new Set());
    paint(node);

    return node;
  }

  setId(node: Node, artistId: number) {
    node.artistId = artistId;
    this.byId.set(artistId, node);
    paint(node);
  }

  addLink(a: Node, b: Node, weight: number) {
    if (a === b || this.neighbors.get(a)!.has(b)) return;

    this.links.push({ source: a, target: b, weight, appear: 0 });
    this.neighbors.get(a)!.add(b);
    this.neighbors.get(b)!.add(a);
  }

  commit(energy = 0.7) {
    this.sim.nodes(this.nodes);
    this.sim.force<ReturnType<typeof forceLink<Node, Link>>>("link")!.links(this.links);
    this.sim.alpha(Math.max(this.sim.alpha(), energy));
  }

  recolor() {
    this.nodes.forEach(paint);
  }

  clear() {
    this.nodes = [];
    this.links = [];
    this.byKey.clear();
    this.byId.clear();
    this.neighbors.clear();
    this.commit(0);
  }
}

function paint(node: Node) {
  node.noise ??= lookupNoise(node.artistId, node.name);
  node.color = node.noise?.color ?? neutral;
}

export function targetRadius(node: Node, graph: Graph) {
  const degree = graph.degree(node);
  const base = node.state === "expanded" ? 11 : 6;
  return base + Math.sqrt(degree) * 1.8;
}
