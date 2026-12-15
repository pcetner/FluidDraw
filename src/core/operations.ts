import { cleanSections, extraMemberIds, partsInOutline, sectionLayout, withSections } from "./section";
import { permanentId } from "./model";
import { newNote, replaceNote, validateNote, orderNote, noteNames } from "./notes";
import { layout } from "./layout";
import { runLayout } from "./layout-command";
import { configurePart, readPartSettings } from "./part-settings";
import type { Schematic } from "./file";
import { checkedWrite, reserveItemId } from "./file";
import type { Part } from "./model";
import { builtInType, findJunction, findLine } from "./model";
import { addPart, deleteItems, idSource, insertPart, placePart, turnParts } from "./edit";
import type { IdSource, LineJoin } from "./edit";
import { addFluid, COLOR, setFluidColor, MAX_NAME, partNameProblem, setPartName, settle, usePresentLetters } from "./names";
import { followChildStates } from "./child";
import { addState, deleteState, followDefault, followParts, isDefaultState, MAX_STATE_NAME, nameProblem, renameState, setFlowRate, setLevel, setPosition } from "./states";
import { addType, changeType, deleteType, setSymbol, restoreSymbol } from "./library";
import { partType, positionsOf } from "./parts";
import { operationSchema } from "./operation-schema";
import type { Operation } from "./operation-schema";
import { attachPart, connect, placement } from "./operation-geometry";
import { editValues } from "./operation-values";
import { lineRef, partInfo, lineInfo, partRef, stateRef } from "./references";
import { problems } from "./problems";
import { joinMessage, splitMessage } from "./value-notes";
import { LINE_FIELDS } from "./values";

type LineProperties = Omit<Extract<Operation, {op: "set_line"}>, "op" | "line" | "fromUse" | "toUse">;
function newLineValues(file: Schematic, values?: LineProperties) {
  if (!values || (values.fluid === undefined && LINE_FIELDS.every((key) => values[key] === undefined))) return file;
  return editValues(file, {...values, op: "set_line", line: file.doc.lines.at(-1)!.id, fromUse:undefined, toUse:undefined});
}

function rename(file: Schematic, id: string, name: string | null): Schematic {
  if (name !== null && partNameProblem(file.doc, file, id, name))
    throw new Error(`Choose an unused part name of 1 to ${MAX_NAME} characters, or use null to restore the suggested name.`);
  return {...file, doc: setPartName(file.doc, id, name ?? undefined)};
}

function apply(file: Schematic, op: Operation, ids: IdSource, joins: LineJoin[], changes: string[]): Schematic {
  const {doc, states} = file;
  if ((op.op === "make_section" || op.op === "set_section") && op.extraMembers) {
    const available = extraMemberIds(doc);
    if (op.extraMembers.some(id => !available.has(id)))
      throw new Error("Choose notes, junctions or pipes with loose ends in this drawing.");
  }
  const edited = (result: {drawing: Schematic; changes: string[]}) => {
    changes.push(...result.changes);
    return result.drawing;
  };
  switch (op.op) {
    case "make_section": {
      const members = op.members?.map(ref => partRef(file,ref).id) ?? partsInOutline(doc,op.outline ?? "");
      const outline = doc.notes?.find(n => n.id === op.outline);
      const section = {id:op.id ?? "group-"+permanentId(),name:op.name ?? (outline?.text.trim() || "Section"),members,
        collapsed:op.collapsed ?? false,...(op.outline && {outline:op.outline}),...(op.extraMembers?.length && {extraMembers:op.extraMembers})};
      return {...file,doc:withSections(doc,[...doc.sections ?? [],section],file)};
    }
    case "set_section":
    case "remove_section": {
      if (!doc.sections?.some(s => s.id === op.section)) throw new Error("Choose a section in this drawing.");
      if (op.op === "remove_section" || op.members?.length === 0)
        return {...file,doc:withSections(doc,doc.sections.filter(s => s.id !== op.section),file)};
      const members = op.members?.map(ref => partRef(file,ref).id);
      const next = withSections(doc,doc.sections.map(s => s.id === op.section ? {...s,...(members && {members}),
        ...(op.extraMembers && {extraMembers:op.extraMembers}),
        ...(op.name !== undefined && {name:op.name}),...(op.collapsed !== undefined && {collapsed:op.collapsed}),
        ...(op.portNames && {portNames:op.portNames})} : s),file);
      if (op.portNames) {
        const keys = new Set([...sectionLayout(next).sections.get(op.section)!.boundary.map(b => b.line.id),
          ...Object.keys(doc.sections.find(s => s.id === op.section)!.portNames ?? {})]);
        if (Object.keys(op.portNames).some(id => !keys.has(id))) throw new Error("Choose a boundary pipe of this section to name its port.");
      }
      return {...file,doc:members && !op.extraMembers ? cleanSections(next,doc) : next};
    }
    case "layout": {
      const selected = op.parts && new Set(op.parts.map(ref => partRef(file, ref).id));
      const next = runLayout(doc,op.mode,selected,file);
      changes.push(next.message);
      return {...file, doc:next.doc};
    }
    case "add_type": return edited(addType(file, op.type));
    case "change_type": return edited(changeType(file, op.type.id, op.type, op.renamedPorts));
    case "delete_type": return edited(deleteType(file, op.type));
    case "set_symbol": return edited(setSymbol(file, op.type, op.style, op.shapes));
    case "restore_symbol": return edited(restoreSymbol(file, op.type, op.style));
    case "put_note": {
      const {id,kind,at} = op.note, old = doc.notes?.find(n => n.id === id);
      const supplied = Object.fromEntries(Object.entries(op.note).filter(([,v]) => v !== undefined));
      const defaults = newNote(kind,at,id,!old || old.kind !== kind);
      const size = old && old.kind !== kind ? {width:defaults.width,height:defaults.height,
        ...(kind === "line" && {noOutline:false})} : {};
      const note = {...defaults,...old,...size,...supplied,id,kind,at};
      validateNote(note);
      const edited = old ? replaceNote(doc,note) : {...doc, notes:[...doc.notes ?? [],note]};
      return {...file,doc:op.note.layer ? orderNote(edited,note,op.note.layer) : edited};
    }
    case "configure_part": {
      const p = partRef(file, op.part);
      const result = configurePart(doc, p, op, op.renamedPorts);
      if (result.message) changes.push(result.message);
      return {...file, doc:result.doc};
    }
    case "add_part": {
      partType(op.type, doc);
      const part: Part = {...readPartSettings(builtInType(op.type,doc), op), id: ids("part"), type: op.type, angle: op.angle ?? 0, at: [0, 0]};
      let next = "from" in op
        ? newLineValues({...file, doc: attachPart(file, part, op, ids)}, op.line)
        : op.at ? {...file, doc: addPart(doc, {...part, at: placement(file, part, op.at)})}
        : {...file, doc: addPart(doc, part)};
      // On the page a new part receives its number before the user types a name.
      if (op.name !== undefined) next = rename({...next, doc: settle(next.doc, file, {doc, names: file})}, part.id, op.name);
      return !("from" in op) && !op.at ? {...next, doc:layout(next.doc, new Set([part.id]), next)} : next;
    }
    case "connect": return newLineValues({...file, doc: connect(file, op.from, op.to, ids)}, op);
    case "insert_part": {
      const part = partRef(file, op.part), line = lineRef(file, op.line);
      const next = insertPart(doc, part.id, line.id, op.at ?? part.at, ids);
      if (!next) throw new Error("Choose two free, opposite ports on one fluid path and a straight pipe segment with room for the part.");
      return {...file, doc: next};
    }
    case "delete": {
      if (doc.notes?.some(n => n.id === op.id)) return {...file,doc:{...doc,notes:doc.notes.filter(n => n.id !== op.id)}};
      const line = findLine(doc, op.id), j = findJunction(doc, op.id);
      return {...file, doc: deleteItems(doc, {lines: line ? [line.id] : [], junctions: j ? [j.id] : [],
        parts: line || j ? [] : [partRef(file, op.id).id]}, (join) => joins.push(join), message => changes.push(message))};
    }
    case "move_part": {
      const part = partRef(file, op.part);
      return {...file, doc: placePart(doc, part.id, placement(file, part, op.at))};
    }
    case "turn_part": {
      const part = partRef(file, op.part);
      return {...file, doc: "by" in op ? turnParts(doc, [part.id], op.by) : placePart(doc, part.id, part.at, op.angle)};
    }
    case "rename_part": return rename(file, partRef(file, op.part).id, op.name);
    case "set_line":
    case "set_part": return editValues(file, op);
    case "set_fluid_color": {
      if (!file.fluids.some(f => f.id === op.fluid)) throw new Error("Choose a fluid in the drawing.");
      if (!COLOR.test(op.color)) throw new Error("Choose a named theme color or a hex color.");
      return {...file,fluids:setFluidColor(file.fluids,op.fluid,op.color)};
    }
    case "add_fluid": {
      if (file.fluids.some((f) => f.name.toLowerCase() === op.name.toLowerCase())) throw new Error("Choose a fluid name that the drawing does not already use.");
      const fresh = addFluid(file.fluids).at(-1)!;
      const fluid = {...fresh, id: op.id ?? fresh.id, name: op.name, letter: op.letter, color: op.color ?? fresh.color};
      return {...file, fluids: [...file.fluids, fluid]};
    }
    case "add_state":
    case "rename_state": {
      const state = op.op === "rename_state" ? stateRef(file, op.state) : undefined;
      if (nameProblem(states, op.name, state?.id)) throw new Error(`Choose an unused state name of 1 to ${MAX_STATE_NAME} characters.`);
      return {...file, states: state ? renameState(states, state.id, op.name) : addState(states, ids("state"), op.name)};
    }
    case "delete_state": {
      const state = stateRef(file, op.state);
      if (isDefaultState(states, state.id)) throw new Error("The default state must stay first. Choose another state to delete.");
      return {...file, states: deleteState(states, state.id)};
    }
    case "set_flow_rate": {
      const state = stateRef(file,op.state), line = lineRef(file,op.line);
      return {...file,states:setFlowRate(states,state.id,line.id,op.rate ?? undefined)};
    }
    case "set_level": {
      const state = stateRef(file,op.state), part = partRef(file,op.part);
      if (builtInType(part.type,doc) !== "tank") throw new Error("Choose a tank to set its level.");
      return {...file,states:setLevel(states,state.id,part,op.level ?? undefined,doc)};
    }
    case "set_position": {
      const state = stateRef(file, op.state), part = partRef(file, op.part), positions = positionsOf(part.type, doc);
      if (!positions.length) throw new Error(`A ${part.type} has no positions. Choose a part with positions.`);
      if (op.position === null && !isDefaultState(states, state.id)) return {...file, states: followDefault(states, state.id, part.id)};
      if (!positions.some((p) => p.id === op.position)) throw new Error(`Choose a position for ${part.id} from ${positions.map((p) => p.id).join(", ")}.`);
      return {...file, states: setPosition(states, state.id, part, op.position!, doc)};
    }
    case "set_title": return {...file, title: op.title};
  }
}

export function createdItems(before: Schematic, after: Schematic) {
  const added = <T extends {id: string}>(old: readonly T[], next: readonly T[]) => {
    const ids = new Set(old.map((row) => row.id));
    return next.filter((row) => !ids.has(row.id));
  };
  return [
    ...added(before.doc.sections ?? [],after.doc.sections ?? []).map(s => ({kind:"section",id:s.id,name:s.name})),
    ...added(before.doc.notes ?? [],after.doc.notes ?? []).map(n => ({kind:"note",id:n.id,name:noteNames[n.kind]})),
    ...added(before.doc.parts, after.doc.parts).map((p) => ({kind: "part", ...partInfo(after, p)})),
    ...added(before.doc.lines, after.doc.lines).map((l) => ({kind: "line", ...lineInfo(after, l)})),
    ...added(before.doc.junctions, after.doc.junctions).map((j) => ({kind: "junction", id: j.id, name: "Junction"})),
    ...added(before.states, after.states).map((s) => ({kind: "state", id: s.id, name: s.name})),
    ...added(before.doc.library?.types ?? [], after.doc.library?.types ?? []).map((t) => ({kind: "type", id: t.id, name: t.name})),
    ...added(before.fluids, after.fluids).map((f) => ({kind: "fluid", id: f.id, name: f.name})),
  ];
}

/** Run one transaction. Only a successful result contains a replacement drawing. */
export function operations(original: Schematic, input: unknown) {
  if (!Array.isArray(input)) return {ok: false, message: "Give the operations as a list in square brackets."} as const;
  let file = original;
  const notes: string[] = [];
  for (const [index, raw] of input.entries()) {
    try {
      const op = operationSchema.read(raw, "the operation");
      const ids = idSource(file.lastId);
      const joins: LineJoin[] = [];
      const next = apply(file, op, ids, joins, notes);
      const structured = next.states===file.states ? next.doc : followChildStates(next.doc,next.states);
      const was = {doc: file.doc, names: file};
      const present = usePresentLetters(cleanSections(structured,file.doc), next.naming, was), naming = present.naming;
      const doc = settle(present.doc, {fluids: next.fluids, naming}, was, next.states[0]!.set,next.states[0]!.id);
      const note = [joinMessage(joins), splitMessage(file.doc, doc)].filter(Boolean).join(" ");
      if (note) notes.push(`Operation ${index + 1}: ${note}`);
      const lastId = {...file.lastId, ...ids.last()};
      if (op.op === "make_section" && op.id) reserveItemId(lastId,op.id);
      if (op.op === "put_note") reserveItemId(lastId,op.note.id);
      file = {...next, naming, doc, states: followParts(next.states, file.doc.parts, doc.parts, doc), lastId};
      const checked = checkedWrite(file);
      if (!checked.ok) throw new Error(checked.problems.join(" "));
    } catch (error) {
      return {ok: false, message: `Operation ${index + 1} failed. ${(error as Error).message}`} as const;
    }
  }
  return {ok: true, file, created: createdItems(original, file), notes, problems: problems(file)} as const;
}
