import "./style.css";
import { drag } from "d3-drag";
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { getCollaborators, type Collaborator } from "./collaborators";
import { Graph, targetRadius, type Link, type Node } from "./graph";
import { findArtistByName, getReleases, noisedexUrl, searchArtists, type Artist } from "./itunes";
import { lookupNoise, ready as noiseReady } from "./noise-index";
import { loadWeb, saveArtist, type SavedState, type SharedWeb } from "./shared-web";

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
    idle: "tap or click to show collaborators",
    loading: "finding collaborators…",
    expanded: `${degree} connection${degree === 1 ? "" : "s"}`,
    empty: "no collaborators found",
    missing: "not found on itunes",
  }[node.state];

  card.innerHTML = "";

  // the genre dot is the one place the chrome borrows a color from the web
  const title = document.createElement("div");
  title.className = "flex items-center gap-2 font-medium";
  const dot = document.createElement("span");
  dot.className = "size-2 flex-none rounded-full";
  dot.style.background = node.color;
  const name = document.createElement("span");
  name.className = "truncate";
  name.textContent = node.name;
  title.append(dot, name);

  const meta = document.createElement("div");
  meta.className = "mt-1 pl-4 text-sm text-soft";
  meta.textContent = [node.noise?.genre, status].filter(Boolean).join(" · ");

  card.append(title, meta);

  if (node.artistId) {
    const link = document.createElement("a");
    link.href = noisedexUrl(node.artistId);
    link.target = "_blank";
    link.rel = "noreferrer";
    link.className = "focus-ring mt-2 ml-4 inline-block rounded text-sm text-muted transition-colors duration-150 ease-out hover:text-ink";
    link.textContent = "open in noisedex ↗";
    card.append(link);
  }

  card.toggleAttribute("data-show", true);
}

function save(node: Node, state: SavedState, collaborators?: Collaborator[]) {
  saveArtist({ name: node.name, artistId: node.artistId, state, collaborators }).catch(() =>
    showToast("couldnt save to the shared web"),
  );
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
        save(node, "missing");
        showToast(`couldnt find ${node.name} on itunes`);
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
    save(node, "expanded", collaborators);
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
  save(node, "idle");
  updateChrome();
}

// adds what is new in the shared web, and keeps what this tab already has
function merge(web: SharedWeb) {
  const before = graph.nodes.length;
  const spread = Math.sqrt(web.artists.length) * 40;

  for (const saved of web.artists) {
    let node = graph.find(saved.artistId ?? undefined, saved.name);

    if (!node) {
      const [x, y] = nearLinked(web, saved.key) ?? [(Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread];
      node = graph.addNode({ name: saved.name, artistId: saved.artistId ?? undefined }, x, y);
    }

    if (node.state === "idle") node.state = saved.state;
  }

  for (const link of web.links) {
    const a = graph.get(link.a);
    const b = graph.get(link.b);
    if (a && b) graph.addLink(a, b, link.weight);
  }

  if (graph.nodes.length > before) graph.commit(before ? 0.3 : 1);
  updateChrome();
}

// new artists from other people start next to an artist they link to
function nearLinked(web: SharedWeb, key: string) {
  for (const { a, b } of web.links) {
    const other = a === key ? graph.get(b) : b === key ? graph.get(a) : undefined;
    if (other) return [other.x! + Math.random() * 20 - 10, other.y! + Math.random() * 20 - 10];
  }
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
    item.className = `flex h-10 cursor-pointer items-center gap-3 rounded-xl px-3 hover:bg-raised ${i === active ? "bg-raised" : ""}`;

    const dot = document.createElement("span");
    dot.className = "size-2 flex-none rounded-full";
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
  const r = node.r * node.appear;
  if (r <= 0.1) return;

  const x = node.x!;
  const y = node.y!;
  const alpha = node.focus;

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
  ctx.font = `${important ? 500 : 400} ${size}px "Geist Variable", ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";

  const alpha = node.focus * node.appear * (important ? 1 : 0.75);
  const y = node.y! + node.r + 5 / camera.k;

  ctx.lineWidth = 3 / camera.k;
  ctx.strokeStyle = `rgba(20,20,21,${0.85 * alpha})`;
  ctx.strokeText(node.name, node.x!, y);
  ctx.fillStyle = `rgba(237,237,237,${alpha})`;
  ctx.fillText(node.name, node.x!, y);
}

updateChrome();
requestAnimationFrame(frame);
input.focus();

loadWeb()
  .then((web) => {
    merge(web);
    if (graph.nodes.length) setTimeout(fit, 1500);
  })
  .catch(() => showToast("couldnt load the shared web"));

// picks up what other people added
setInterval(() => {
  if (!document.hidden) loadWeb().then(merge, () => {});
}, 20_000);
