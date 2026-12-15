import type { CloseUp, Document, End, Line, Section, Vec } from "./model";
import { add, same, sub } from "./geometry";

const zero: Vec = [0,0];
const get = <T>(map: Readonly<Record<string,T>> | undefined,id: string) =>
  map && Object.hasOwn(map,id) ? map[id] : undefined;

/** Both directions use the same offsets. Keep the source coordinates of
 * untouched points exactly, even when a large translation lost precision. */
export function offsetView(view: Document, offsets: CloseUp, original?: Document): Document {
  if (!Object.keys(offsets).length) return view;
  function shift(p: Vec,d: Vec | undefined,old?: Vec): Vec {
    if (!d || same(d,zero)) return p;
    if (!original) return add(p,d);
    if (old && same(add(old,d),p)) return old;
    return sub(p,d);
  }
  const oldItems = new Map([...original?.parts ?? [],...original?.junctions ?? [],...original?.notes ?? []].map(i => [i.id,i]));
  const oldLines = new Map(original?.lines.map(l => [l.id,l]));
  function move<T extends {id:string; at:Vec}>(item: T): T {
    const at = shift(item.at,get(offsets.at,item.id),oldItems.get(item.id)?.at);
    return at === item.at ? item : {...item,at};
  }
  const notes = view.notes?.map(n => {
    const next = move(n), size = get(offsets.size,n.id);
    if (!size || n.kind !== "rectangle") return next;
    const old = original?.notes?.find(note => note.id === n.id);
    const [width,height] = shift([n.width,n.height],size,old && [old.width,old.height]);
    return {...next,width,height};
  });
  const lines = view.lines.map(line => {
    const old = oldLines.get(line.id);
    function end(which: "from" | "to"): End {
      const e = line[which], was = old?.[which];
      if (!("point" in e)) return e;
      const point = shift(e.point,get(offsets[which],line.id),was && "point" in was ? was.point : undefined);
      return point === e.point ? e : {...e,point};
    }
    const from = end("from"), to = end("to"), path = get(offsets.bends,line.id);
    const bends = path ? line.bends.map((p,i) => shift(p,path[i],old?.bends[i])) : line.bends;
    return from === line.from && to === line.to && bends === line.bends ? line : {...line,from,to,bends};
  });
  return {...view,parts:view.parts.map(move),junctions:view.junctions.map(move),...(notes && {notes}),lines};
}

/** Extend the saved map only for new items. Work in the coordinates the user
 * saw when placing them. New items in a batch cannot affect one another. */
export function extendOffsets(view: Document, before: Document, offsets: CloseUp, boxRoutes?: ReadonlySet<string>,
  extras?: ReadonlySet<string>): CloseUp {
  const items = [...before.parts,...before.junctions,...before.notes ?? []];
  const ids = new Set(items.map(i => i.id)), lines = new Map(before.lines.map(l => [l.id,l]));
  const at = {...offsets.at}, from = {...offsets.from}, to = {...offsets.to}, bends = {...offsets.bends};
  let changed = false;
  function nearest([x,y]: Vec) {
    let distance = Infinity, delta = zero;
    for (const item of items) {
      const d = (item.at[0]-x)**2+(item.at[1]-y)**2;
      if (d < distance) { distance = d; delta = get(offsets.at,item.id) ?? zero; }
    }
    return delta;
  }
  function assign(map: Record<string,Vec>,id: string,p: Vec) {
    const d = nearest(p);
    if (!same(d,zero)) { map[id] = d; changed = true; }
  }
  for (const item of [...view.parts,...view.junctions,...view.notes ?? []]) {
    if (!ids.has(item.id) && !extras?.has(item.id)) assign(at,item.id,item.at);
  }
  for (const l of view.lines) {
    if (extras?.has(l.id)) continue;
    const old = lines.get(l.id);
    if ("point" in l.from && (!old || !("point" in old.from))) assign(from,l.id,l.from.point);
    if ("point" in l.to && (!old || !("point" in old.to))) assign(to,l.id,l.to.point);
    // In focus the raw bends can change independently of a collapsed route.
    if (!boxRoutes?.has(l.id) && l.bends.length !== (old?.bends.length ?? 0)) {
      const previous = get(bends,l.id);
      const path = l.bends.map(p => {
        const i = old?.bends.findIndex(q => same(p,q)) ?? -1;
        return i < 0 ? nearest(p) : previous?.[i] ?? zero;
      });
      if (path.some(p => !same(p,zero))) { bends[l.id] = path; changed = true; }
      else if (previous) { delete bends[l.id]; changed = true; }
    }
  }
  return changed ? compact({at,from,to,bends,...(offsets.size && {size:offsets.size})}) : offsets;
}

function compact(offsets: CloseUp): CloseUp {
  return Object.fromEntries(Object.entries(offsets).filter(([,map]) => Object.keys(map).length));
}

export function matchingBends(line: Line, count: number, sections?: readonly Section[]) {
  return line.bends.length === count || sections?.some(s =>
    s.collapsed && get(s.bends,line.id)?.length === count);
}

export function cleanOffsets(doc: Document): Document {
  const offsets = doc.closeUp;
  if (!offsets) return doc;
  const items = new Set([...doc.parts,...doc.junctions,...doc.notes ?? [],...doc.sections ?? []].map(i => i.id));
  const frames = new Map(doc.notes?.filter(n => n.kind === "rectangle").map(n => [n.id,n]));
  const lines = new Map(doc.lines.map(l => [l.id,l]));
  let changed = false;
  const kept: Record<string,Record<string,unknown>> = {};
  for (const [key,map] of Object.entries(offsets)) {
    const entries = Object.entries(map).filter(([id]) => {
      if (key === "at") return items.has(id);
      if (key === "size") {
        // A rectangle resized in raw coordinates can be smaller than the saved reduction.
        const frame = frames.get(id), [dx,dy] = offsets.size![id]!;
        return frame && frame.width+dx > 0 && frame.height+dy > 0;
      }
      const l = lines.get(id);
      if (!l) return false;
      if (key === "bends") return matchingBends(l,offsets.bends![id]!.length,doc.sections);
      return "point" in l[key as "from" | "to"];
    });
    if (entries.length !== Object.keys(map).length) changed = true;
    if (entries.length) kept[key] = Object.fromEntries(entries);
  }
  return changed ? {...doc,closeUp:kept} : doc;
}
