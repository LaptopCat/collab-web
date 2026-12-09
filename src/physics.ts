// the page side of physics.worker.ts: sends it what the web grew, and puts the nodes where it says
import { targetRadius, type Graph, type Node } from "./graph";

export type ToWorker =
  | {
      type: "commit";
      // x, y, vx and vy of each node added since the last commit
      added: Float32Array;
      // source index, target index and weight of each link added since the last commit
      links: Int32Array;
      // radius, degree and charge of every node, those change as the web grows
      attrs: Float32Array;
      energy: number;
      decay: number;
    }
  | { type: "hold"; index: number; x: number; y: number }
  | { type: "release"; index: number }
  // the page drew the last step, so the worker can take the next one
  | { type: "drawn" };

export class Physics {
  private worker = new Worker(new URL("./physics.worker.ts", import.meta.url), { type: "module" });
  private sent = { nodes: 0, links: 0 };
  private held: Node | undefined;
  private fresh = false;

  constructor(private graph: Graph) {
    this.worker.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      const nodes = graph.nodes;
      const count = Math.min(nodes.length, data.length / 2);

      for (let i = 0; i < count; i++) {
        if (nodes[i] === this.held) continue;
        nodes[i].x = data[i * 2];
        nodes[i].y = data[i * 2 + 1];
      }

      this.fresh = true;
    };
  }

  private post(message: ToWorker, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer);
  }

  commit(energy: number) {
    const { nodes, links } = this.graph;

    const added = new Float32Array((nodes.length - this.sent.nodes) * 4);
    nodes.slice(this.sent.nodes).forEach((node, i) => added.set([node.x!, node.y!, node.vx ?? 0, node.vy ?? 0], i * 4));

    const newLinks = new Int32Array((links.length - this.sent.links) * 3);
    links.slice(this.sent.links).forEach((link, i) => newLinks.set([link.source.index!, link.target.index!, link.weight], i * 3));

    const attrs = new Float32Array(nodes.length * 3);
    nodes.forEach((node, i) =>
      attrs.set([targetRadius(node, this.graph), this.graph.degree(node), node.state === "expanded" ? -600 : -220], i * 3),
    );

    this.sent = { nodes: nodes.length, links: links.length };

    // a big web settles sooner, each step of its physics is slow
    const decay = nodes.length > 1000 ? 0.03 : 0.012;
    this.post({ type: "commit", added, links: newLinks, attrs, energy, decay }, [added.buffer, newLinks.buffer, attrs.buffer]);
  }

  // pins a node under the finger, it follows right away and the worker pulls the rest after it
  hold(node: Node, x: number, y: number) {
    this.held = node;
    node.x = x;
    node.y = y;
    this.post({ type: "hold", index: node.index!, x, y });
  }

  release(node: Node) {
    this.held = undefined;
    this.post({ type: "release", index: node.index! });
  }

  // called once a frame. true when the nodes moved since the last frame
  frame() {
    if (!this.fresh) return false;
    this.fresh = false;
    this.post({ type: "drawn" });
    return true;
  }
}
