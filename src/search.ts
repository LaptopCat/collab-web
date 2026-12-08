// the search field both pages share, with a results list you can pick from by keyboard

interface Options<T> {
  search(term: string): Promise<T[]>;
  show(item: T): { name: string; color?: string; meta?: string };
  pick(item: T): void;
}

export function createSearch<T>({ search, show, pick }: Options<T>) {
  const input = document.querySelector<HTMLInputElement>("#search")!;
  const results = document.querySelector<HTMLUListElement>("#results")!;

  let token = 0;
  let timer: number | undefined;
  let found: T[] = [];
  let active = 0;

  function render() {
    results.innerHTML = "";
    results.classList.toggle("hidden", !found.length);

    found.forEach((item, i) => {
      const { name, color, meta } = show(item);

      const row = document.createElement("li");
      row.className = `flex h-10 cursor-pointer items-center gap-3 rounded-xl px-3 hover:bg-raised ${i === active ? "bg-raised" : ""}`;

      const dot = document.createElement("span");
      dot.className = "size-2 flex-none rounded-full";
      dot.style.background = color ?? "var(--color-muted)";

      const label = document.createElement("span");
      label.className = "truncate";
      label.textContent = name;

      const extra = document.createElement("span");
      extra.className = "ml-auto text-sm whitespace-nowrap text-muted";
      extra.textContent = meta ?? "";

      row.append(dot, label, extra);
      row.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        choose(item);
      });
      results.append(row);
    });
  }

  function close() {
    found = [];
    render();
  }

  function choose(item: T) {
    pick(item);
    input.value = "";
    close();
  }

  input.addEventListener("input", () => {
    const term = input.value.trim();
    clearTimeout(timer);

    if (!term) return close();

    timer = window.setTimeout(async () => {
      const current = ++token;
      const items = await search(term).catch(() => []);
      if (current !== token) return;
      found = items;
      active = 0;
      render();
    }, 220);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!found.length) return;
      active = (active + (event.key === "ArrowDown" ? 1 : -1) + found.length) % found.length;
      render();
    } else if (event.key === "Enter" && found[active]) {
      choose(found[active]);
    } else if (event.key === "Escape") {
      close();
      input.blur();
    }
  });

  input.addEventListener("blur", close);

  window.addEventListener("keydown", (event) => {
    if (event.key === "/" && document.activeElement !== input) {
      event.preventDefault();
      input.focus();
    }
  });

  input.focus();
}
