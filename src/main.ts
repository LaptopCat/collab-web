import "./style.css";
import { drag } from "d3-drag";
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { getCollaborators } from "./collaborators";
import { Graph, targetRadius, type Link, type Node } from "./graph";
import { findArtistByName, getReleases, noisedexUrl, searchArtists, type Artist } from "./itunes";
import { lookupNoise, ready as noiseReady } from "./noise-index";

// more than this turns a big artist into a hairball
const maxCollaborators = 40;

const canvas = document.querySelector<HTMLCanvasElement>("#canvas")!;
const ctx = canvas.getContext("2d")!;
const input = document.querySelector<HTMLInputElement>("#search")!;
const results = document.querySelector<HTMLUListElement>("#results")!;
const card = document.querySelector<HTMLDivElement>("#card")!;
const empty = document.querySelector<HTMLDivElement>("#empty")!;
const stats = document.querySelector<HTMLSpanElement>("#stats")!;
const toast = document.querySelector<HTMLDivElement>("#toast")!;

const graph = new Graph();

noiseReady.then(() => graph.recolor());

let width = 0;
let height = 0;
let dpr = 1;

function resize() {
  dpr = window.devicePixelRatio || 1;
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
}

resize();
window.addEventListener("resize", resize);

const view = select(canvas);

// world origin starts in the middle of the screen
const home = () => zoomIdentity.translate(width / 2, height / 2);

let camera: ZoomTransform = home();

const zoomer = zoom<HTMLCanvasElement, unknown>()
  .scaleExtent([0.15, 4])
  .on("zoom", ({ transform }) => (camera = transform));

let hovered: Node | undefined;
let selected: Node | undefined;
let dragged: Node | undefined;

function nodeAt(sx: number, sy: number) {
  const [x, y] = camera.invert([sx, sy]);
  return graph.sim.find(x, y, 30 / camera.k);
}

let toastTimer: number | undefined;

function showToast(message: string) {
  toast.textContent = message;
  toast.toggleAttribute("data-show", true);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.toggleAttribute("data-show", false), 2600);
}

function updateChrome() {
  empty.classList.toggle("opacity-0", graph.nodes.length > 0);
  stats.textContent = graph.nodes.length
    ? `${graph.nodes.length} artists · ${graph.links.length} links`
    : "";
  renderCard();
}

function renderCard() {
  const node = hovered ?? selected;

  if (!node) {
    card.toggleAttribute("data-show", false);
    return;
  }

  const degree = graph.degree(node);

  const status = {
    idle: "click to show collaborators",
    loading: "finding collaborators…",
    expanded: `${degree} connection${degree === 1 ? "" : "s"}`,
    empty: "no collaborators found",
    missing: "not found on itunes",
  }[node.state];

  card.innerHTML = "";
  card.style.setProperty("--accent", node.color);

  const title = document.createElement("div");
  title.className = "font-semibold";
  title.textContent = node.name;

  const meta = document.createElement("div");
  meta.className = "mt-0.5 text-sm text-muted";
  meta.textContent = [node.noise?.genre, status].filter(Boolean).join(" · ");

  card.append(title, meta);

  if (node.artistId) {
    const link = document.createElement("a");
    link.href = noisedexUrl(node.artistId);
    link.target = "_blank";
    link.rel = "noreferrer";
    link.className = "mt-2 inline-block text-sm opacity-80 hover:opacity-100";
    link.textContent = "open in noisedex ↗";
    card.append(link);
  }

  card.toggleAttribute("data-show", true);
}

async function expand(node: Node) {
  if (node.state !== "idle") return;

  node.state = "loading";
  updateChrome();

  try {
    if (!node.artistId) {
      const artist = await findArtistByName(node.name);

      if (!artist) {
        node.state = "missing";
        showToast(`couldnt find ${node.name} on itunes`);
        return;
      }

      graph.setId(node, artist.artistId);
    }

    const { artist, releases } = await getReleases(node.artistId!);

    const collaborators = (
      await getCollaborators({ artistId: node.artistId!, artistName: artist?.artistName ?? node.name }, releases)
    ).slice(0, maxCollaborators);

    if (!collaborators.length) {
      node.state = "empty";
      showToast(`no collaborators found for ${node.name}`);
      return;
    }

    node.state = "expanded";

    // new ones bloom out of the clicked node in a ring
    const offset = Math.random() * Math.PI * 2;

    collaborators.forEach((collaborator, i) => {
      const angle = offset + (i / collaborators.length) * Math.PI * 2;
      const other = graph.addNode(
        collaborator,
        node.x! + Math.cos(angle) * 14,
        node.y! + Math.sin(angle) * 14,
        Math.cos(angle) * 9,
        Math.sin(angle) * 9,
      );

      // already on the canvas: the link pulls the two together
      graph.addLink(node, other, collaborator.releases);
    });

    graph.commit(0.9);
  } catch {
    node.state = "idle";
    showToast("itunes didnt answer, try again");
  } finally {
    updateChrome();
  }
}

function addArtist(artist: Artist) {
  const existing = graph.find(artist.artistId, artist.artistName);

  if (existing) {
    selected = existing;
    view.transition().duration(600).call(zoomer.translateTo, existing.x!, existing.y!);
    updateChrome();
    return;
  }

  // a bit off-center so a second web does not start inside the first one
  const offset = graph.nodes.length ? 160 / camera.k : 0;
  const angle = Math.random() * Math.PI * 2;
  const [cx, cy] = camera.invert([width / 2, height / 2]);
  const x = cx + Math.cos(angle) * offset;
  const y = cy + Math.sin(angle) * offset;

  const node = graph.addNode({ name: artist.artistName, artistId: artist.artistId }, x, y);
  selected = node;
  graph.commit(0.3);
  updateChrome();
}

let searchToken = 0;
let searchTimer: number | undefined;
let found: Artist[] = [];
let active = 0;

function renderResults() {
  results.innerHTML = "";
  results.classList.toggle("hidden", !found.length);

  found.forEach((artist, i) => {
    const item = document.createElement("li");
    item.className = `flex cursor-pointer items-center gap-2.5 rounded-[10px] px-3 py-2.5 hover:bg-white/7 ${i === active ? "bg-white/7" : ""}`;

    const dot = document.createElement("span");
    dot.className = "size-2.5 flex-none rounded-full";
    const noise = lookupNoise(artist.artistId, artist.artistName);
    dot.style.background = noise?.color ?? "var(--color-muted)";

    const name = document.createElement("span");
    name.className = "truncate";
    name.textContent = artist.artistName;

    const genre = document.createElement("span");
    genre.className = "ml-auto text-sm whitespace-nowrap text-muted";
    genre.textContent = noise?.genre ?? artist.primaryGenreName ?? "";

    item.append(dot, name, genre);
    item.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      pick(artist);
    });
    results.append(item);
  });
}

function pick(artist: Artist) {
  addArtist(artist);
  input.value = "";
  found = [];
  renderResults();
}

input.addEventListener("input", () => {
  const term = input.value.trim();
  clearTimeout(searchTimer);

  if (!term) {
    found = [];
    renderResults();
    return;
  }

  searchTimer = window.setTimeout(async () => {
    const token = ++searchToken;
    const artists = await searchArtists(term).catch(() => []);
    if (token !== searchToken) return;
    found = artists;
    active = 0;
    renderResults();
  }, 220);
});

input.addEventListener("keydown", (event) => {
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (!found.length) return;
    active = (active + (event.key === "ArrowDown" ? 1 : -1) + found.length) % found.length;
    renderResults();
  } else if (event.key === "Enter" && found[active]) {
    pick(found[active]);
  } else if (event.key === "Escape") {
    found = [];
    renderResults();
    input.blur();
  }
});

input.addEventListener("blur", () => {
  found = [];
  renderResults();
});

window.addEventListener("keydown", (event) => {
  if (event.key === "/" && document.activeElement !== input) {
    event.preventDefault();
    input.focus();
  }
});

// drag starts only on a node, so drags on the background go to zoom and pan
view
  .call(
    drag<HTMLCanvasElement, unknown, Node | undefined>()
      .container(canvas)
      .subject((event) => nodeAt(event.x, event.y))
      .on("drag", (event) => {
        dragged = event.subject;
        graph.sim.alphaTarget(0.25);
        [dragged!.fx, dragged!.fy] = camera.invert([event.x, event.y]);
      })
      .on("end", () => {
        if (dragged) dragged.fx = dragged.fy = null;
        dragged = undefined;
        graph.sim.alphaTarget(0);
      }),
  )
  .call(zoomer)
  .call(zoomer.transform, camera)
  .on("dblclick.zoom", null);

// not "click": d3 cancels it on touch when the finger moves a pixel
let tap: { id: number; x: number; y: number } | undefined;

canvas.addEventListener("pointerdown", (event) => {
  // a second finger means a pinch, not a tap
  tap = event.isPrimary ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined;
});

canvas.addEventListener("pointerup", (event) => {
  const isTap = tap?.id === event.pointerId && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) < 10;
  tap = undefined;
  if (!isTap) return;

  selected = nodeAt(event.clientX, event.clientY);
  if (selected) expand(selected);
  updateChrome();
});

canvas.addEventListener("pointercancel", () => (tap = undefined));

canvas.addEventListener("pointermove", (event) => {
  const node = nodeAt(event.clientX, event.clientY);
  if (node === hovered) return;
  hovered = node;
  canvas.style.cursor = node ? "pointer" : "grab";
  renderCard();
});

canvas.addEventListener("pointerleave", () => {
  hovered = undefined;
  renderCard();
});

function fit() {
  if (!graph.nodes.length) return;

  const xs = graph.nodes.map((n) => n.x!);
  const ys = graph.nodes.map((n) => n.y!);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];

  const k = Math.max(0.15, Math.min(1.4, (width - 120) / (maxX - minX + 80), (height - 200) / (maxY - minY + 80)));
  const fitted = home().scale(k).translate(-(minX + maxX) / 2, -(minY + maxY) / 2);
  view.transition().duration(600).call(zoomer.transform, fitted);
}

document.querySelector("#fit")!.addEventListener("click", fit);

document.querySelector("#clear")!.addEventListener("click", () => {
  graph.clear();
  hovered = selected = undefined;
  view.transition().duration(600).call(zoomer.transform, home());
  updateChrome();
  input.focus();
});

const lerp = (from: number, to: number, t: number) => from + (to - from) * t;

function withAlpha(hex: string, alpha: number) {
  return hex + Math.round(alpha * 255).toString(16).padStart(2, "0");
}

function frame() {
  if (graph.sim.alpha() > graph.sim.alphaMin() || graph.sim.alphaTarget() > 0) graph.sim.tick();

  const focus = hovered ?? dragged;
  const near = focus && graph.neighbors.get(focus);

  for (const node of graph.nodes) {
    node.appear = lerp(node.appear, 1, 0.08);
    node.r = lerp(node.r, targetRadius(node, graph), 0.12);
    const lit = !focus || node === focus || near?.has(node);
    node.focus = lerp(node.focus, lit ? 1 : 0.18, 0.15);
    node.spin += 0.08;
  }

  draw(focus);
  requestAnimationFrame(frame);
}

function draw(focus: Node | undefined) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  ctx.translate(camera.x, camera.y);
  ctx.scale(camera.k, camera.k);

  for (const link of graph.links) drawLink(link, focus);
  for (const node of graph.nodes) drawNode(node);
  for (const node of graph.nodes) drawLabel(node, focus);
}

function drawLink(link: Link, focus: Node | undefined) {
  link.appear = lerp(link.appear, 1, 0.06);

  const { source: a, target: b } = link;
  const lit = focus && (a === focus || b === focus);
  const alpha = (lit ? 0.75 : 0.22) * link.appear * Math.min(a.focus, b.focus) ** (lit ? 0 : 1);

  // a slight bend reads as more organic than a ruler line
  const mx = (a.x! + b.x!) / 2;
  const my = (a.y! + b.y!) / 2;
  const dx = b.x! - a.x!;
  const dy = b.y! - a.y!;
  const bend = 0.08;

  const gradient = ctx.createLinearGradient(a.x!, a.y!, b.x!, b.y!);
  gradient.addColorStop(0, withAlpha(a.color, alpha));
  gradient.addColorStop(1, withAlpha(b.color, alpha));

  ctx.beginPath();
  ctx.moveTo(a.x!, a.y!);
  ctx.quadraticCurveTo(mx - dy * bend, my + dx * bend, b.x!, b.y!);
  ctx.strokeStyle = gradient;
  ctx.lineWidth = (0.8 + Math.log2(1 + link.weight) * 0.7) * (lit ? 1.4 : 1);
  ctx.stroke();
}

function drawNode(node: Node) {
  const r = node.r * easeOutBack(node.appear);
  if (r <= 0.1) return;

  const x = node.x!;
  const y = node.y!;
  const alpha = node.focus;

  if (node.state === "expanded") {
    const glow = ctx.createRadialGradient(x, y, r * 0.5, x, y, r * 3);
    glow.addColorStop(0, withAlpha(node.color, 0.28 * alpha));
    glow.addColorStop(1, withAlpha(node.color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, r * 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);

  if (node.state === "expanded") {
    ctx.fillStyle = withAlpha(node.color, alpha);
    ctx.fill();
  } else {
    ctx.fillStyle = withAlpha(node.color, (node.state === "idle" || node.state === "loading" ? 0.3 : 0.12) * alpha);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = withAlpha(node.color, (node.state === "missing" ? 0.4 : 0.9) * alpha);
    ctx.setLineDash(node.state === "missing" || node.state === "empty" ? [2, 3] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  if (node.state === "loading") {
    ctx.beginPath();
    ctx.arc(x, y, r + 4, node.spin, node.spin + Math.PI * 1.2);
    ctx.strokeStyle = withAlpha(node.color, 0.9);
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    ctx.stroke();
  }

  if (node === selected) {
    ctx.beginPath();
    ctx.arc(x, y, r + 3.5, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}

function drawLabel(node: Node, focus: Node | undefined) {
  const important = node.state === "expanded" || node === focus || node === selected;
  const zoomedIn = camera.k > 0.75;
  const nearFocus = focus && graph.neighbors.get(focus)?.has(node);

  if (!important && !zoomedIn && !nearFocus) return;

  // labels stay the same size on screen
  const size = (important ? 13 : 11) / camera.k;
  ctx.font = `${important ? 600 : 450} ${size}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  const alpha = node.focus * node.appear * (important ? 1 : 0.75);
  const y = node.y! + node.r + 5 / camera.k;

  ctx.lineWidth = 3 / camera.k;
  ctx.strokeStyle = `rgba(12,12,15,${0.85 * alpha})`;
  ctx.strokeText(node.name, node.x!, y);
  ctx.fillStyle = `rgba(236,236,241,${alpha})`;
  ctx.fillText(node.name, node.x!, y);
}

function easeOutBack(t: number) {
  const c = 1.4;
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2;
}

updateChrome();
requestAnimationFrame(frame);
input.focus();
