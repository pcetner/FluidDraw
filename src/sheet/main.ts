// The symbol sheet: every part type in every style and every position, side
// by side. It reads the same data as the editor and draws with the same
// function, so what the sheet shows is what a drawing shows.

import type { Angle, PartSymbol, PartType, Position, Rect, StyleId, Vec } from "../core/model";
import { rectOf, rotate } from "../core/geometry";
import { groups, styles, symbolOf, typesIn } from "../core/parts";
import { svg, symbol } from "../editor/symbol";

/** Room around the body of a part in its drawing, in page units. */
const ROOM = 8;
const SIZES = [1, 2, 4] as const;
const ANGLES: readonly Angle[] = [0, 90, 180, 270];
const PORT_R = 3.2; // screen pixels
const THEME_KEY = "fluiddraw-theme";

function need<T extends Element>(selector: string): T {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`The page has no element "${selector}".`);
  return node;
}

function element<K extends keyof HTMLElementTagNameMap>(name: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** How the sheet shows the symbols. */
const view: { size: number; angle: Angle } = { size: 2, angle: 0 };

const turned = (b: Rect, angle: Angle): Rect => {
  const corners: Vec[] = [[b.x0, b.y0], [b.x1, b.y1]];
  return rectOf(corners.map((corner) => rotate(corner, angle)));
};

/** One drawing of a part type: a style, a position (or none), at the size and the angle of the sheet. */
function picture(type: PartType, style: StyleId, position: Position | undefined): SVGSVGElement {
  const { size, angle } = view;
  const b = turned(type.bounds, angle);
  const x = b.x0 - ROOM, y = b.y0 - ROOM, w = b.x1 - b.x0 + 2 * ROOM, h = b.y1 - b.y0 + 2 * ROOM;
  const body = type.bounds;
  const part = svg("g", { class: position ? `part role-${position.role}` : "part", transform: `rotate(${angle})` }, [
    symbol(type, style, position?.id, angle),
    svg("rect", { class: "body-box", x: body.x0, y: body.y0, width: body.x1 - body.x0, height: body.y1 - body.y0 }),
    ...type.ports.map((port) => {
      const dot = svg("circle", { class: "port", cx: port.at[0], cy: port.at[1], r: PORT_R / size });
      const title = svg("title");
      title.textContent = `Port "${port.displayName ?? port.name}"`;
      dot.append(title);
      return dot;
    }),
  ]);
  const name = position ? `${type.name}, ${position.name.toLowerCase()}` : type.name;
  const node = svg("svg", { viewBox: `${x} ${y} ${w} ${h}`, width: w * size, height: h * size, role: "img", "aria-label": name }, [part]);
  // The dots of the paper are 10 units apart, and one dot is at the position of the part.
  node.style.setProperty("--grid", `${10 * size}px`);
  node.style.backgroundPosition = `${(-x - 5) * size}px ${(-y - 5) * size}px`;
  return node;
}

function figures(type: PartType, style: StyleId): HTMLElement {
  const row = element("div", "figures");
  const positions = type.positions ?? [];
  for (const position of positions.length > 0 ? positions : [undefined]) {
    const figure = element("figure");
    figure.append(picture(type, style, position));
    if (position) {
      const caption = element("figcaption");
      caption.append(element("span", `swatch ${position.role}`), position.name);
      figure.append(caption);
    }
    row.append(figure);
  }
  return row;
}

/** The status, the note and the sources of one symbol. */
function about(drawn: PartSymbol): HTMLElement {
  const box = element("div", "about");
  const label = drawn.status === "own design" ? "FluidDraw design" : drawn.status[0]!.toUpperCase() + drawn.status.slice(1);
  box.append(element("p", drawn.status === "not checked against the standard" ? "status unchecked" : "status", label));
  if (drawn.uses) {
    const name = styles.find((style) => style.id === drawn.uses)?.name ?? drawn.uses;
    box.append(element("p", "", `The same drawing as in the ${name} style.`));
  }
  if (drawn.note) box.append(element("p", "", drawn.note));
  if (drawn.sources.length > 0) {
    const list = element("ol");
    list.setAttribute("aria-label", "Compared with");
    for (const source of drawn.sources) {
      const item = element("li");
      if (source.url) {
        const link = element("a", "", source.title);
        link.href = source.url;
        link.target = "_blank";
        link.rel = "noopener";
        item.append(link);
      } else item.append(source.title);
      list.append(item);
    }
    box.append(element("p", "", "Compared with:"), list);
  }
  return box;
}

function facts(type: PartType): HTMLElement {
  const box = element("div", "facts");
  const ports = type.ports.map((port) => port.displayName ?? port.name).join(", ");
  box.append(element("span", "", `${type.ports.length === 1 ? "Port" : "Ports"}: ${ports}`));
  const positions = type.positions ?? [];
  box.append(element("span", "", positions.length === 0 ? "No positions"
    : `Positions: ${positions.map((position) => position.name.toLowerCase()).join(", ")}`));
  const b = type.bounds;
  box.append(element("span", "", `Body: ${b.x1 - b.x0} by ${b.y1 - b.y0}`));
  return box;
}

const sheet = need<HTMLElement>("#sheet");

function draw(): void {
  sheet.replaceChildren(...groups.map((group) => {
    const section = element("section");
    section.append(element("h2", "", group.name));
    const table = element("table");
    const columns = element("colgroup");
    columns.append(element("col", "part"), ...styles.map(() => element("col")));
    const head = element("thead"), headRow = element("tr");
    headRow.append(element("th", "", "Part"), ...styles.map((style) => {
      const cell = element("th");
      cell.scope = "col";
      cell.append(element("b", "", style.name), style.about);
      return cell;
    }));
    head.append(headRow);
    const body = element("tbody");
    for (const type of typesIn(group.id)) {
      const row = element("tr");
      row.dataset.type = type.type;
      const name = element("th");
      name.scope = "row";
      name.append(element("h3", "", type.name), facts(type));
      row.append(name, ...styles.map((style) => {
        const cell = element("td");
        cell.dataset.style = style.id;
        cell.append(figures(type, style.id), about(symbolOf(type, style.id)));
        return cell;
      }));
      body.append(row);
    }
    table.append(columns, head, body);
    section.append(table);
    return section;
  }));
}

// ---------------------------------------------------------------- controls

/** A row of buttons of which one is pressed. */
function choice<T extends number>(container: HTMLElement, values: readonly T[], label: (value: T) => string, current: () => T, choose: (value: T) => void): void {
  const buttons = values.map((value) => {
    const button = element("button", "", label(value));
    button.type = "button";
    button.addEventListener("click", () => { choose(value); sync(); draw(); });
    container.append(button);
    return { value, button };
  });
  const sync = (): void => { for (const { value, button } of buttons) button.setAttribute("aria-pressed", String(value === current())); };
  sync();
}

choice(need<HTMLElement>("#size"), SIZES, (size) => `${size}×`, () => view.size, (size) => { view.size = size; });
choice(need<HTMLElement>("#turn"), ANGLES, (angle) => `${angle}°`, () => view.angle, (angle) => { view.angle = angle; });

function toggle(id: string, className: string): void {
  const box = need<HTMLInputElement>(id);
  const sync = (): void => { sheet.classList.toggle(className, !box.checked); };
  box.addEventListener("change", sync);
  sync();
}
toggle("#ports", "no-ports");
toggle("#body", "no-body");
toggle("#colour", "no-colour");

// The theme: dark until the button is used. The editor uses the same choice.
const root = document.documentElement;
const theme = need<HTMLButtonElement>("#theme");
const setTheme = (dark: boolean): void => {
  root.dataset.theme = dark ? "dark" : "light";
  theme.textContent = dark ? "Light" : "Dark";
  theme.title = `Use ${dark ? "light" : "dark"} colors`;
};
let saved: string | null = null;
try { saved = localStorage.getItem(THEME_KEY); } catch { /* storage is off: use dark */ }
setTheme(saved !== "light");
theme.addEventListener("click", () => {
  const dark = root.dataset.theme === "light";
  setTheme(dark);
  try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch { /* the choice lasts until a reload */ }
});
need<HTMLButtonElement>("#print").addEventListener("click", () => window.print());

draw();
