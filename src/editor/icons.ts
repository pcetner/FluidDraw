// The icons of the page: 16 by 16, drawn with one thin line. The shapes are those of the accepted design.

const NS = "http://www.w3.org/2000/svg";

const PATHS = {
  duplicate: "M2 3h8v8H2zM6 13h7V6M4 7h4M6 5v4", paste: "M5 4H3v10h10V4h-2M5 2h6v4H5z",
  mirrorX: "M8 2v12M2 12h4V5zM14 12h-4V5z", mirrorY: "M2 8h12M4 2v4h7zM4 14v-4h7z",
  copyMirrorX: "M7 2v12M1 12h4V5zM13 12H9V5zM12 3h3m-1.5-1.5v3",
  copyMirrorY: "M2 7h12M3 1v4h7zM3 13V9h7zM12 12h3m-1.5-1.5v3",
  front: "M2 2h8v8H2zM7 12v2h7V7h-2", back: "M6 6h8v8H6zM3 9H2V2h7v1",
  rectangle: "M2 4h12v8H2z", circle: "M14 8a6 6 0 1 1-12 0 6 6 0 1 1 12 0",
  arc: "M2 12a7 7 0 0 1 12-5", polygon: "M2 11l3-8 7 1 2 8-7 2z", port: "M2 8h5m6 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  left: "M10 3 5 8l5 5", right: "M6 3l5 5-5 5", down: "M4 6l4 4 4-4", close: "M4 4l8 8M12 4l-8 8", plus: "M8 3v10M3 8h10", minus: "M3 8h10",
  undo: "M6 3 3 6l3 3M3 6h6a4 4 0 0 1 0 8H7", redo: "M10 3l3 3-3 3M13 6H7a4 4 0 0 0 0 8h2", search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM11 11l3 3",
  more: "M3.5 8h.01M8 8h.01M12.5 8h.01", hide: "M9 4 5 8l4 4M13 4v8", parts: "M3 3h4v4H3zM9 3h4v4H9zM3 9h4v4H3zM9 9h4v4H9z",
  turnl: "M3 3v4h4M3.4 7A5 5 0 1 1 3 9", turnr: "M13 3v4H9M12.6 7A5 5 0 1 0 13 9", copy: "M6 6h7v7H6zM10 6V3H3v7h3", trash: "M3 4.5h10M6.5 4V2.5h3V4M4.5 4.5l.6 9h5.8l.6-9",
  swap: "M3 6h10l-3-3M13 10H3l3 3", file: "M4 2h5l3 3v9H4zM9 2v3h3", open: "M2 13V4h4l1.5 2H14v7z",
  flow: "M2 5h8l-2.5-2.5M10 5 7.5 7.5M6 11h8l-2.5-2.5M14 11l-2.5 2.5",
  options: "M6.7 1.2h2.6l.4 1.6 1 .4 1.5-.8 1.8 1.8-.8 1.5.4 1 1.6.4v2.6l-1.6.4-.4 1 .8 1.5-1.8 1.8-1.5-.8-1 .4-.4 1.6H6.7l-.4-1.6-1-.4-1.5.8L2 12.6l.8-1.5-.4-1-1.6-.4V7.1l1.6-.4.4-1L2 4.2l1.8-1.8 1.5.8 1-.4z M10.4 8.4a2.4 2.4 0 1 1-4.8 0 2.4 2.4 0 0 1 4.8 0z",
  gear: "M3 4.5h6M12 4.5h1M3 11.5h1M7 11.5h6M10.5 6a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM5.5 13a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  keys: "M2 4h12v8H2zM5 9.5h6M4.5 6.7h.01M7 6.7h.01M9.5 6.7h.01M11.7 6.7h.01", theme: "M8 2.5a5.5 5.5 0 1 0 0 11zM8 2.5a5.5 5.5 0 0 1 0 11", pen: "M3 13l.7-3L11 2.7 13.3 5 6 12.3z",
  select: "M4 2.5 12 8 8.4 8.9 6.6 12.6z", line: "M3 13 13 3", text: "M4 4V3h8v1M8 3v10M6.5 13h3", download: "M8 2.5v8M4.5 7.5 8 11l3.5-3.5M3 13.5h10",
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, small = false): SVGSVGElement {
  const node = document.createElementNS(NS, "svg");
  node.setAttribute("class", small ? "i small" : "i");
  node.setAttribute("viewBox", "0 0 16 16");
  node.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", PATHS[name]);
  node.append(path);
  return node;
}

/** A square button with an icon. `help` is its tooltip and its name for a screen reader. */
export function iconButton(name: IconName, help: string): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "icon";
  node.title = help;
  node.setAttribute("aria-label", help);
  node.append(icon(name));
  return node;
}
