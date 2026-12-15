import { commands, isMac, keysFor, refusedKey } from "./commands";
import type { Bindings, CommandId } from "./commands";
import { commonUnits, unitGroup, unitsFor } from "../core/units";
import type { UnitId, ValueKind } from "../core/units";

export const OPTIONS_KEY = "fluiddraw-options";
export interface Options {
  theme: "dark" | "light" | "system" | "time";
  lightAt: string;
  darkAt: string;
  grid: boolean;
  snap: boolean;
  names: boolean;
  /** Earlier pages saved `flow`, also when the user had not chosen it. That value is not read. */
  flowView: boolean;
  animation: "normal" | "fast" | "off";
  labels: "small" | "normal" | "large";
  units: "last" | "US" | "metric";
  lastUnits: Partial<Record<ValueKind, UnitId>>;
  bindings: Bindings;
}
export const defaults: Options = {theme:"dark", lightAt:"07:00", darkAt:"19:00", grid:true, snap:true,
  names:true, flowView:true, animation:"normal", labels:"normal", units:"last", lastUnits:{}, bindings:{}};

function object(value: unknown): Record<string,unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string,unknown> : {};
}
function choice<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}
const hour = (value: unknown, fallback: string) => typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;

export function validateOptions(input: unknown, mac = isMac): Options {
  const data = object(input), bindings: Bindings = {}, lastUnits: Options["lastUnits"] = {};
  const saved = object(data.bindings), units = object(data.lastUnits);
  for (const c of commands) {
    const keys = saved[c.id];
    if (Array.isArray(keys) && keys.every(k => typeof k === "string" && !refusedKey(k,c)))
      bindings[c.id] = [...new Set<string>(keys)];
  }
  // A damaged override cannot shadow another command. Restoring a default can expose another collision.
  let changed: boolean;
  do {
    changed = false;
    const taken = new Map<string, CommandId>();
    for (const c of commands) for (const key of keysFor(c.id,bindings,mac)) {
      const token = c.scope + ":" + key, other = taken.get(token);
      if (other && other !== c.id) {
        for (const id of [other,c.id]) if (bindings[id]) { delete bindings[id]; changed = true; }
      } else taken.set(token,c.id);
    }
  } while (changed);
  for (const kind of new Set((Object.keys(commonUnits) as ValueKind[]).map(unitGroup))) {
    const unit = unitsFor(kind).find(u => u.id === units[kind]);
    if (unit) lastUnits[kind] = unit.id;
  }
  const bool = (key: "grid"|"snap"|"flowView"|"names") => typeof data[key] === "boolean" ? data[key] : defaults[key];
  return {theme:choice(data.theme,["dark","light","system","time"],defaults.theme),
    lightAt:hour(data.lightAt,defaults.lightAt), darkAt:hour(data.darkAt,defaults.darkAt),
    grid:bool("grid"), snap:bool("snap"), names:bool("names"), flowView:bool("flowView"),
    animation:choice(data.animation,["normal","fast","off"],defaults.animation),
    labels:choice(data.labels,["small","normal","large"],defaults.labels),
    units:choice(data.units,["last","US","metric"],defaults.units), lastUnits, bindings};
}

type StoragePort = Pick<Storage,"getItem"|"setItem">;
export function optionsStore(storage?: StoragePort) {
  let value = defaults, stored: string | null | undefined;
  try {
    const raw = stored = storage?.getItem(OPTIONS_KEY);
    if (raw != null) value = validateOptions(JSON.parse(raw));
    else if (storage) {
      value = validateOptions({theme:storage.getItem("fluiddraw-theme"), names:storage.getItem("fluiddraw-names") !== "hidden"});
      stored = JSON.stringify(value);
      storage.setItem(OPTIONS_KEY,stored);
    }
  } catch { /* Storage is optional. */ }
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(change: Partial<Options>) {
      // Another drawing or the symbol sheet may have saved other options since this page opened.
      try {
        const latest = storage?.getItem(OPTIONS_KEY);
        if (latest != null && latest !== stored) value = validateOptions(JSON.parse(latest));
      } catch { /* Keep the options already in use. */ }
      value = validateOptions({...value,...change});
      try {
        const text = JSON.stringify(value);
        storage?.setItem(OPTIONS_KEY,text);
        stored = text;
      } catch { /* Keep the change for this visit. */ }
      for (const notify of listeners) notify();
    },
    subscribe(notify: () => void) { listeners.add(notify); return () => listeners.delete(notify); },
  };
}
function browserStorage() {
  try { return typeof window !== "undefined" ? window.localStorage : undefined; } catch { return undefined; }
}
export const options = optionsStore(browserStorage());
export function keyText(id: CommandId) { return keysFor(id,options.get().bindings).join(" or "); }
export function keyHint(id: CommandId, label: string) {
  const keys = keyText(id);
  return keys ? label+" ("+keys+")" : label;
}
export function defaultUnit(kind: ValueKind): UnitId {
  const {units,lastUnits} = options.get(), group = unitGroup(kind), common = commonUnits[group];
  if (units === "last") return lastUnits[group] ?? common[0]!;
  // The rating of a filter is in micrometers in both systems.
  return group !== "filterRating" && common.find(id => unitsFor(group).some(u => u.id === id && u.system === units)) || common[0]!;
}
export const labelFactor = () => ({small:.8, normal:1, large:1.3})[options.get().labels];
export function animationFactor(speed = options.get().animation,
  reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) {
  return reduced || speed === "off" ? 0 : speed === "fast" ? .5 : 1;
}

function minutes(time: string) {
  return Number(time.slice(0,2))*60 + Number(time.slice(3));
}
export function themeAt(o: Options, now: Date, systemDark: boolean): "dark" | "light" {
  if (o.theme === "system") return systemDark ? "dark" : "light";
  if (o.theme !== "time") return o.theme;
  const light = minutes(o.lightAt), dark = minutes(o.darkAt), t = now.getHours()*60 + now.getMinutes();
  return (light <= dark ? t >= light && t < dark : t >= light || t < dark) ? "light" : "dark";
}

export function applyAppearance(redraw: () => void) {
  const colors = matchMedia("(prefers-color-scheme: dark)"), motion = matchMedia("(prefers-reduced-motion: reduce)");
  let timer = 0;
  function update() {
    const o = options.get(), root = document.documentElement, now = new Date();
    root.dataset.theme = themeAt(o,now,colors.matches);
    root.dataset.grid = String(o.grid);
    const factor = animationFactor(o.animation,motion.matches);
    root.dataset.motion = factor === 0 ? "off" : "on";
    root.style.setProperty("--animation-factor",String(factor));
    clearTimeout(timer);
    if (o.theme === "time") {
      const delays = [o.lightAt,o.darkAt].map(time => {
        const next = new Date(now), minute = minutes(time);
        next.setHours(Math.floor(minute/60),minute%60,0,0);
        if (next <= now) next.setDate(next.getDate()+1);
        return next.getTime()-now.getTime();
      });
      timer = window.setTimeout(update,Math.min(...delays));
    }
    redraw();
  }
  colors.addEventListener("change",update);
  motion.addEventListener("change",update);
  document.addEventListener("visibilitychange",update);
  options.subscribe(update);
  update();
}
