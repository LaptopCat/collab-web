// pick two nodes and trace the shortest path between them across the web
import type { Graph, Node } from "./graph";
import { nameKey } from "./name-key";
import { createSearch } from "./search";

interface View {
  showPath(nodes: Node[]): void;
  focusOn(node: Node): void;
  selected(): Node | undefined;
  onChange(listener: () => void): void;
}

export function createPath(graph: Graph, web: View) {
  const panel = document.querySelector<HTMLDivElement>("#path")!;
  const toggle = document.querySelector<HTMLButtonElement>("#path-toggle")!;
  const result = document.querySelector<HTMLDivElement>("#path-result")!;
  const inputs = ["#path-from", "#path-to"].map((id) => document.querySelector<HTMLInputElement>(id)!);

  const ends: (Node | undefined)[] = [undefined, undefined];

  const isOpen = () => panel.hasAttribute("data-show");

  function searchNodes(term: string) {
    const key = nameKey(term);
    const matches = graph.nodes.filter((node) => node.key.includes(key));

    // exact first, then names that start with the term, then the best connected
    const rank = (node: Node) => (node.key === key ? 0 : node.key.startsWith(key) ? 1 : 2);
    return matches.sort((a, b) => rank(a) - rank(b) || graph.degree(b) - graph.degree(a)).slice(0, 8);
  }

  inputs.forEach((input, i) => {
    createSearch<Node>({
      input,
      results: input.nextElementSibling as HTMLUListElement,
      search: async (term) => searchNodes(term),
      show: (node) => ({ name: node.name, color: node.color, meta: node.noise?.genre }),
      pick: (node) => setEnd(i, node),
    });

    // emptying a field forgets that end
    input.addEventListener("input", () => {
      if (!input.value.trim() && ends[i]) setEnd(i, undefined);
    });

    // half typed text goes back to the picked name
    input.addEventListener("blur", () => (input.value = ends[i]?.name ?? ""));
  });

  function setEnd(i: number, node: Node | undefined) {
    ends[i] = node;
    inputs[i].value = node?.name ?? "";
    trace();
  }

  function open(show: boolean) {
    panel.toggleAttribute("data-show", show);
    toggle.setAttribute("aria-pressed", String(show));

    if (!show) {
      ends.fill(undefined);
      inputs.forEach((input) => (input.value = ""));
      trace();
      return;
    }

    // the node you were looking at is a good place to start
    const selected = web.selected();
    if (selected && !ends[0]) setEnd(0, selected);

    // on a phone the keyboard would cover the web you want to tap on
    if (matchMedia("(pointer: fine)").matches) inputs[ends[0] ? 1 : 0].focus();
  }

  toggle.addEventListener("click", () => open(!isOpen()));
  document.querySelector("#path-close")!.addEventListener("click", () => open(false));

  // the path on screen, so a web that grows only moves the camera when the path changes
  let shown = "";

  function trace() {
    const [from, to] = ends;
    const path = from && to ? graph.pathBetween(from, to) : undefined;
    const id = path?.map((node) => node.key).join("|") ?? "";

    if (id !== shown) {
      shown = id;
      web.showPath(path ?? []);
    }

    renderResult(path);
  }

  function renderResult(path: Node[] | undefined) {
    result.innerHTML = "";

    if (!path) {
      const hint = document.createElement("p");
      hint.className = "text-sm text-muted";
      hint.textContent =
        ends[0] && ends[1]
          ? "not connected yet. grow more of the web, the path shows up once they connect"
          : "search for two, or tap them on the web";
      result.append(hint);
      return;
    }

    const steps = path.length - 1;
    const count = document.createElement("p");
    count.className = "mb-1 font-mono text-xs text-muted tabular-nums";
    count.textContent = `${steps} step${steps === 1 ? "" : "s"}`;

    const list = document.createElement("ol");
    list.className = "max-h-[40dvh] overflow-y-auto";

    for (const node of path) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.className =
        "focus-ring flex h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-2 text-left transition-colors duration-150 ease-out hover:bg-raised";

      const dot = document.createElement("span");
      dot.className = "size-2 flex-none rounded-full";
      dot.style.background = node.color;

      const name = document.createElement("span");
      name.className = "truncate";
      name.textContent = node.name;

      button.append(dot, name);
      button.addEventListener("click", () => web.focusOn(node));
      row.append(button);
      list.append(row);
    }

    result.append(count, list);
  }

  // the web grows while the panel is open, which can connect the two ends or make the path shorter
  let links = 0;

  web.onChange(() => {
    if (graph.links.length === links) return;
    links = graph.links.length;
    if (ends[0] && ends[1]) trace();
  });

  renderResult(undefined);

  return {
    // while picking, a tap on the web fills the next empty end instead of growing the node
    tap(node: Node) {
      const i = ends.findIndex((end) => !end);
      if (!isOpen() || i < 0) return false;
      setEnd(i, node);
      return true;
    },
  };
}
