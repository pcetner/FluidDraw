import type { Document, End, Part } from "./model";
import { checkTank, clampPlace, defaultTank, tankBounds, tankPort, tankSchema } from "./part-geometry";
import { normalise, replacePart } from "./edit";
import { portPosition } from "./geometry";

export type PartSettings = Pick<Part, "mirrored" | "tank" | "connectorName" | "symbolSize">;

export function readPartSettings(type: string, raw: Record<string, unknown>): PartSettings {
  const { tank, symbolSize, connectorName, mirrored } = raw;
  const settings: { -readonly [K in keyof PartSettings]: PartSettings[K] } = {};
  if (mirrored !== undefined) {
    if (typeof mirrored !== "boolean") throw new Error("Use true or false for the mirror setting.");
    settings.mirrored = mirrored;
  }
  if (tank !== undefined) {
    if (type !== "tank") throw new Error("Only a tank can have tank geometry.");
    settings.tank = tankSchema.read(tank, "the tank");
    checkTank(settings.tank);
  }
  if (symbolSize !== undefined) {
    if (type !== "ball-valve" || (symbolSize !== "normal" && symbolSize !== "small" && symbolSize !== "smallest"))
      throw new Error("Choose Normal, Small, or Smallest for a ball valve.");
    settings.symbolSize = symbolSize;
  }
  if (connectorName !== undefined) {
    if (type !== "off-page-connector" || typeof connectorName !== "string" || connectorName !== connectorName.trim()
      || !connectorName || connectorName.length > 64 || /[\x00-\x1f]/.test(connectorName))
      throw new Error("Give the off-page connector a name of 1 to 64 visible characters.");
    settings.connectorName = connectorName;
  }
  return settings;
}

export function configurePart(doc: Document, part: Part, settings: PartSettings, renamed: Readonly<Record<string,string>> = {}) {
  let next = settings;
  const moved: string[] = [];
  if (settings.tank) {
    const tank = settings.tank, b = tankBounds(tank);
    const previous = part.tank ?? defaultTank;
    const oldBounds = tankBounds(previous);
    const outside = new Set(previous.ports.filter(p => {
      const [x,y] = tankPort(oldBounds,p).at;
      return x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1;
    }).map(p => Object.hasOwn(renamed,p.name) ? renamed[p.name]! : p.name));
    const ports = tank.ports.map(port => {
      const place = clampPlace(b, port.side, port.place);
      if (outside.has(port.name) || place !== port.place) moved.push(port.name);
      if (place === port.place) return port;
      return {...port, place};
    });
    next = {...next, tank:{...tank, ports}};
  }
  const updated = {...part, ...readPartSettings(part.type, next)};
  let drawing = replacePart(doc, updated);
  if (updated.tank) {
    const names = new Set(updated.tank.ports.map(p => p.name));
    const fix = (end: End): End => {
      if (!("part" in end) || end.part !== part.id) return end;
      const name = Object.hasOwn(renamed,end.port) ? renamed[end.port]! : end.port;
      if (names.has(name)) return name === end.port ? end : {...end, port:name};
      return {point:portPosition(part, end.port, doc)!};
    };
    drawing = {...drawing, lines:doc.lines.map(l => {
      const from = fix(l.from), to = fix(l.to);
      return from === l.from && to === l.to ? l : {...l,from,to};
    })};
  }
  return {doc:normalise(drawing), message:moved.length ? "Moved these ports to the nearest place on the tank border: " + moved.join(", ") + "." : ""};
}

export function connectorPartners(doc: Document, part: Part): Part[] {
  if (part.type !== "off-page-connector" || !part.connectorName) return [];
  const group = doc.parts.filter(p => p.type === part.type && p.connectorName === part.connectorName);
  const i = group.findIndex(p => p.id === part.id);
  return [...group.slice(i+1), ...group.slice(0,i)];
}
