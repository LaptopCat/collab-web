// the physics of the web, off the main thread so a big web still pans and zooms smoothly.
// it takes one step per frame the page draws, and sends back where every node is
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import type { ToWorker } from "./physics";

interface Body extends SimulationNodeDatum {
  radius: number;
  degree: number;
  charge: number;
}

interface Spring {
  source: Body;
  target: Body;
  weight: number;
}

const bodies: Body[] = [];
const springs: Spring[] = [];

const sim = forceSimulation<Body, Spring>()
  .velocityDecay(0.32)
  .alphaDecay(0.012)
  .alphaMin(0.002)
  .force(
    "link",
    forceLink<Body, Spring>()
      .distance((l) => 70 + l.source.radius + l.target.radius + 60 / Math.sqrt(l.weight))
      .strength((l) => 0.7 / Math.min(l.source.degree, l.target.degree)),
  )
  .force("charge", forceManyBody<Body>().strength((b) => b.charge).distanceMax(700).theta(0.9))
  .force("collide", forceCollide<Body>((b) => b.radius + 6).strength(0.6))
  .force("x", forceX<Body>(0).strength(0.012))
  .force("y", forceY<Body>(0).strength(0.012))
  .stop();

// a step was sent and the page has not drawn it yet
let waiting = false;

function step() {
  if (waiting || (sim.alpha() < sim.alphaMin() && sim.alphaTarget() === 0)) return;

  sim.tick();

  const positions = new Float32Array(bodies.length * 2);
  bodies.forEach((body, i) => {
    positions[i * 2] = body.x!;
    positions[i * 2 + 1] = body.y!;
  });

  waiting = true;
  self.postMessage(positions, { transfer: [positions.buffer] });
}

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  if (data.type === "drawn") waiting = false;
  if (data.type === "commit") commit(data);

  if (data.type === "hold" && bodies[data.index]) {
    const body = bodies[data.index];
    [body.fx, body.fy] = [data.x, data.y];
    sim.alphaTarget(0.25);
  }

  if (data.type === "release" && bodies[data.index]) {
    const body = bodies[data.index];
    body.fx = body.fy = null;
    sim.alphaTarget(0);
  }

  step();
};

function commit({ added, links, attrs, energy, decay }: Extract<ToWorker, { type: "commit" }>) {
  for (let i = 0; i < added.length; i += 4) {
    bodies.push({ x: added[i], y: added[i + 1], vx: added[i + 2], vy: added[i + 3], radius: 0, degree: 0, charge: 0 });
  }

  bodies.forEach((body, i) => {
    body.radius = attrs[i * 3];
    body.degree = attrs[i * 3 + 1];
    body.charge = attrs[i * 3 + 2];
  });

  for (let i = 0; i < links.length; i += 3) {
    springs.push({ source: bodies[links[i]], target: bodies[links[i + 1]], weight: links[i + 2] });
  }

  // setting the nodes and links again makes every force read the new sizes and degrees
  sim.nodes(bodies);
  sim.force<ReturnType<typeof forceLink<Body, Spring>>>("link")!.links(springs);
  sim.alphaDecay(decay);
  sim.alpha(Math.max(sim.alpha(), energy));
}
