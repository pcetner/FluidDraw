import type { Document, End, LabelSide, Part, Vec } from "./model";
import { builtInType } from "./model";
import { checkTank, clampPlace, legacyTank, tankBounds, tankSchema } from "./part-geometry";
import { normalise, replacePart } from "./edit";
import { partOptions } from "./part-types/fields";
import { readCapacity, writeValue } from "./units";
import { add, inRect, partBounds, partPorts, portPosition, rotate, sub, turn } from "./geometry";
import { HOSE, MAX_HOSE } from "./part-types/water-system";
import { partType } from "./parts";
import { equalData } from "./json";
import { matchPorts } from "./port-renames";

export type PartSettings = Pick<Part, "mirrored" | "tank" | "connectorName" | "symbolSize" | "visibleLength" | "namePosition">;
export const nameSides: readonly LabelSide[] = ["above","below","left","right"];
/** A change of the settings. "automatic" removes the side that the user chose for the name. */
export type SettingsChange = Omit<PartSettings,"namePosition"> & {readonly namePosition?: LabelSide | "automatic"};

export function readPartSettings(type: string | undefined, raw: Record<string, unknown>, keepCapacityText = false): PartSettings {
  const { tank, symbolSize, connectorName, mirrored, visibleLength, namePosition } = raw;
  const settings: { -readonly [K in keyof PartSettings]: PartSettings[K] } = {};
  if (mirrored !== undefined) {
    if (typeof mirrored !== "boolean") throw new Error("Use true or false for the mirror setting.");
    settings.mirrored = mirrored;
  }
  if (namePosition !== undefined && namePosition !== "automatic") {
    const side = nameSides.find(s => s === namePosition);
    if (!side) throw new Error('"namePosition" must be "above", "below", "left", or "right". Remove it to place the name automatically.');
    settings.namePosition = side;
  }
  if (tank !== undefined) {
    if (type !== "tank") throw new Error("Only a tank can have tank geometry.");
    const {useLook,doubleWall,capacity,showCapacity,use,holdsLiquid,...geometry} = tankSchema.read(tank, "the tank");
    const volume = capacity === undefined ? undefined : readCapacity(capacity);
    settings.tank = {...geometry, ...(useLook !== undefined && {useLook}), ...(doubleWall !== undefined && {doubleWall}),
      ...(volume && {capacity:keepCapacityText ? capacity : writeValue(volume)}), ...(showCapacity !== undefined && {showCapacity}),
      ...((holdsLiquid ?? use !== "washed") ? {} : {holdsLiquid:false})};
    checkTank(settings.tank);
  }
  if (symbolSize !== undefined) {
    if (!type || !partOptions(type).includes("symbolSize"))
      throw new Error("Only ball valves and pressure gauges have a symbol size setting.");
    if (symbolSize !== "normal" && symbolSize !== "small" && !(type !== "pressure-gauge" && symbolSize === "smallest"))
      throw new Error(type === "pressure-gauge" ? "Choose Normal or Small for a pressure gauge." : "Choose Normal, Small, or Smallest for a ball valve.");
    settings.symbolSize = symbolSize;
  }
  if (visibleLength !== undefined) {
    if (type !== "flexible-hose") throw new Error("Only a flexible hose has a visible length.");
    if (typeof visibleLength !== "number" || !Number.isInteger(visibleLength / 2) || visibleLength < 2 || visibleLength > MAX_HOSE)
      throw new Error(`Give the visible length as an even number of grid steps from 2 to ${MAX_HOSE}.`);
    if (visibleLength !== HOSE) settings.visibleLength = visibleLength;
  }
  if (connectorName !== undefined) {
    if (type !== "off-page-connector" || typeof connectorName !== "string" || connectorName !== connectorName.trim()
      || !connectorName || connectorName.length > 64 || /[\x00-\x1f]/.test(connectorName))
      throw new Error("Give the off-page connector a name of 1 to 64 visible characters.");
    settings.connectorName = connectorName;
  }
  return settings;
}

/** Move one end of a hose along its axis. The other end stays in its place. */
export function stretchHose(doc: Document, part: Part, port: string, to: Vec): Document {
  const side = Math.sign(partType(part,doc).ports.find(p => p.name === port)!.at[0]);
  const half = (part.visibleLength ?? HOSE) * 5, along = rotate(sub(to,part.at),turn(0,-part.angle))[0] * side;
  const length = Math.max(2,Math.min(MAX_HOSE,Math.round((along+half)/20)*2));
  const {visibleLength: _old,...rest} = part;
  return normalise(replacePart(doc,{...rest,at:add(part.at,rotate([side*(length*5-half),0],part.angle)),...(length !== HOSE && {visibleLength:length})}));
}

export function configurePart(doc: Document, part: Part, settings: SettingsChange, renamed: Readonly<Record<string,string>> = {}) {
  const type = builtInType(part.type,doc), tank = settings.tank;
  const {namePosition: _side,...unplaced} = part;
  const kept: Part = settings.namePosition === undefined ? part : unplaced;
  if (!tank) {
    if (Object.keys(renamed).length) throw new Error("Supply the changed tank ports when renaming a port.");
    const {visibleLength,...rest} = kept;
    const base = settings.visibleLength === undefined ? kept : rest;
    return {doc:normalise(replacePart(doc,{...base,...readPartSettings(type,settings)})), message:""};
  }
  const previous = part.tank ?? legacyTank, bounds = tankBounds(tank);
  const oldForNew = matchPorts(previous.ports,tank.ports,renamed);
  const newForOld = new Map([...oldForNew].map(([to,from]) => [from,to]));
  const moved = new Set<string>();
  const ports = tank.ports.map(port => {
    const place = clampPlace(bounds,port.side,port.place);
    if (place === port.place) return port;
    moved.add(port.name);
    return {...port,place};
  });
  const pickLook = tank.useLook === undefined && (tank.shape !== previous.shape || tank.doubleWall !== previous.doubleWall)
    && doc.library?.symbols.some(s => s.type === part.type && s.style === "custom");
  let updated = {...kept,...readPartSettings(type,{...settings,tank:{...tank,...(pickLook && {useLook:true}),ports}},tank.capacity === previous.capacity)};
  const resized = tank.width !== previous.width || tank.height !== previous.height;
  if (!resized && !Object.keys(renamed).length && updated.mirrored === part.mirrored && equalData(ports,previous.ports)) {
    // Appearance and volume do not move endpoints or change hand-routed bends.
    return {doc:equalData(part,updated) ? doc : replacePart(doc,updated),message:""};
  }
  if (resized) {
    const before = partBounds(part,doc), after = partBounds(updated,doc);
    updated = {...updated,at:add(part.at,[before.x0-after.x0,before.y1-after.y1])};
    const anchored = partBounds(updated,doc);
    for (const old of partPorts(part,doc)) {
      const name = newForOld.get(old.name);
      if (name !== undefined && !inRect(old.at,anchored)) moved.add(name);
    }
  }
  const fix = (end: End): End => {
    if (!("part" in end) || end.part !== part.id) return end;
    const name = newForOld.get(end.port);
    if (name !== undefined) return name === end.port ? end : {...end,port:name};
    return {point:portPosition(part,end.port,doc)!};
  };
  const lines = doc.lines.map(l => {
    const from = fix(l.from), to = fix(l.to);
    return from === l.from && to === l.to ? l : {...l,from,to};
  });
  return {doc:normalise({...replacePart(doc,updated),lines}),
    message:moved.size ? "Moved these ports to the nearest place on the tank border: " + [...moved].join(", ") + "." : ""};
}

export function connectorPartners(doc: Document, part: Part): Part[] {
  if (!part.connectorName || builtInType(part.type,doc) !== "off-page-connector") return [];
  const group = doc.parts.filter(p => p.type === part.type && p.connectorName === part.connectorName);
  const i = group.findIndex(p => p.id === part.id);
  return [...group.slice(i+1), ...group.slice(0,i)];
}
