import { keyHint, options } from "./options";
// The panel on the right side. It appears when something is selected and
// shows the properties of the selection: of one part, of one line, or what
// several items share. While the page compares two states, it lists the
// parts that change. The content comes from selection-actions.ts and
// state-actions.ts. This file only makes the markup.

import { sectionLayout, visibleFootprint } from "../core/section";
import { sectionPanel, sectionTools } from "./section-panel";
import { focusSource } from "../core/section-focus";
import { noteBounds } from "../core/notes";
import { replaceLine } from "../core/edit";
import { controls, partOptions } from "../core/part-types/fields";
import { withEndUse } from "../core/values";
import { flowEntry, flowRateOf, setFlowRate } from "../core/states";
import { rateText } from "../core/flow-rates";
import { DEFAULT_ATMOSPHERE_PSIA, parseFlowRate, readFlowRate, writeValue } from "../core/units";
import { pageRates, rateUnits } from "./flow-actions";
import { unitControl } from "./unit-control";
import { keepPropertyControl, levelFields, locationFields, noteProperties, partProperties } from "./drawing-properties-ui";
import { partLabel } from "../core/names";
import { selectedUse } from "./child-actions";
import { parentPortField } from "./child-ui";
import { connectorPartners } from "../core/part-settings";
import { openSymbol } from "./open-symbol-ui";
import type { Part } from "../core/model";
import { builtInType, findLine, findPart } from "../core/model";
import { partBounds } from "../core/geometry";
import { deleteSelection, flipSelection, showItem, turnSelection } from "./actions";
import type { Page } from "./actions";
import type { App } from "./app";
import type { NoticeOptions } from "./chrome";
import { afterPanelClick, button, byId, element, focusIn, keepFocus } from "./dom";
import { icon, iconButton } from "./icons";
import { clearOf } from "./layout";
import { glide } from "./glide";
import { PART_NAME_MESSAGES, chooseFluid, fluidChoices, labelOf, renamePart, useSuggestedName } from "./name-actions";
import { menuLine, openMenu, seg } from "./overlay-ui";
import { startCopy } from "./value-actions";
import { valueSection } from "./value-ui";
import { fluidColour } from "./render";
import type { EndInfo, NameSide, Panel, PartPanel } from "./selection-actions";
import { autoRoute, nameChoices, panel, setNameSide } from "./selection-actions";
import type { AlsoChanged, Card, Comparison } from "./state-actions";
import { comparison, endCompare, followAgain, setNormalPosition, setPositions, switchPositionIn } from "./state-actions";

/** What the panel needs from the rest of the page. */
export interface SideHost {
  readonly page: Page;
  /** Tell the user that a change of the Default State also changed other states. */
  tell(change: AlsoChanged | null): void;
  /** Show a message that can have a button. */
  notice(text: string, options?: NoticeOptions): { close(): void };
}

/** A message with Undo stays this long, in milliseconds. */
const UNDO_MS = 9000;

const section = (...nodes: (Node | string)[]): HTMLElement => { const node = element("section"); node.append(...nodes); return node; };
const rows = (...items: HTMLElement[]): HTMLElement => {
  const list = element("ul", "rows");
  list.append(...items.map((item) => { const li = element("li"); li.append(item); return li; }));
  return list;
};
const swatch = (role: string | null): Node => (role ? element("i", `sw ${role}`) : document.createTextNode(""));
/** A dot in the colour of a fluid. */
function fluidSwatch(colour: string | null): HTMLElement {
  const dot = element("i", "sw");
  dot.style.background = colour ?? "var(--wire)";
  return dot;
}

export function installSide(app: App, host: SideHost): void {
  const side = byId("side");
  const values = valueSection(app);
  const clearOffers = () => side.querySelectorAll(".unit-offer").forEach(offer => offer.remove());
  side.addEventListener("input", clearOffers);
  let key = "", sectionDoc: App["doc"] | undefined;
  /** The selection that the panel last moved the drawing for, in a narrow window. */
  let cleared = "";
  // The message about the fluid of the lines has an Undo button. It goes away when Undo no longer takes that change back.
  let fluidSaid: { current(): boolean; close(): void } | null = null;
  app.watch(() => {
    clearOffers();
    if (fluidSaid && !fluidSaid.current()) { fluidSaid.close(); fluidSaid = null; }
  });

  function head(title: string, sub: string, closeHelp: string, close: () => void): HTMLElement {
    const header = element("header");
    const text = element("div", "grow");
    text.append(element("h3", "", title), element("p", "", sub));
    const x = iconButton("close", closeHelp);
    x.dataset.key = "close";
    x.addEventListener("click", close);
    header.append(text, x);
    return header;
  }

  /**
   * The name of a part at the top of the panel. A click on the name puts a
   * text field in its place. Enter or a click elsewhere saves the name, and
   * Esc keeps the old name. A name that is not allowed stays in the field,
   * with the reason under it.
   */
  function nameHead(model: PartPanel, header: HTMLElement): void {
    const id = model.part.id, info = model.name;
    const h3 = header.querySelector("h3")!, text = h3.parentElement!;
    const show = button("name-edit", info.name, "Click to type another name for this part");
    show.dataset.key = "name";
    h3.replaceChildren(show);
    if (info.typed) {
      const line = element("p", "note", "You typed this name. ");
      const back = button("link", "Use the suggested name", `Remove the typed name. The part gets the name ${info.suggestion} again.`);
      back.dataset.key = "suggested";
      back.addEventListener("click", () => useSuggestedName(app, id));
      line.append(back);
      text.append(line);
    }
    show.addEventListener("click", () => {
      const live = findPart(app.doc,id);
      if (!live) return;
      const name = labelOf(app,live);
      const field = element("input", "field name-field");
      field.type = "text";
      field.dataset.key = "name";
      field.dataset.part = id;
      field.spellcheck = false;
      field.autocomplete = "off";
      field.value = name;
      field.title = "The name of the part. Enter saves it, Esc keeps the old name.";
      field.setAttribute("aria-label", `New name for ${name}`);
      const problem = element("p", "note problem");
      problem.setAttribute("role", "alert");
      problem.hidden = true;
      const loads = app.loads;
      let done = false;
      const finish = (save: boolean, focus: boolean): void => {
        if (done || !field.isConnected) return;
        const why = save && loads === app.loads ? renamePart(app, id, field.value) : undefined;
        if (why) {
          problem.replaceChildren(element("i", "warn-dot"), PART_NAME_MESSAGES[why](field.value.trim()));
          problem.hidden = false;
          field.setAttribute("aria-invalid", "true");
          return;
        }
        done = true;
        problem.remove();
        h3.replaceChildren(show);
        if (focus) show.focus();
      };
      field.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(true, true); }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false, true); }
      });
      field.addEventListener("input", () => { problem.hidden = true; field.removeAttribute("aria-invalid"); });
      field.addEventListener("blur", () => { finish(true, false); app.invalidate(); });
      h3.replaceChildren(field);
      h3.after(problem);
      field.focus();
      field.select();
    });
  }

  function foot(turn: boolean): HTMLElement {
    const footer = element("footer");
    if (turn) {
      const left = iconButton("turnl", keyHint("turn-left","Turn left")), right = iconButton("turnr", keyHint("turn-right","Turn right"));
      left.dataset.key = "turn-left";
      right.dataset.key = "turn-right";
      left.addEventListener("click", () => turnSelection(app, -90));
      right.addEventListener("click", () => turnSelection(app, 90));
      footer.append(left, right);
      const flips = element("div","flip-row");
      for (const [key,label,name,axis] of [["flip-horizontal","Flip left to right","mirrorX","horizontal"],["flip-vertical","Flip top to bottom","mirrorY","vertical"]] as const) {
        const flip = button("text","",keyHint(key,label));
        flip.dataset.key = key;
        flip.setAttribute("aria-label",label);
        flip.append(icon(name),label);
        flip.addEventListener("click",() => flipSelection(app,axis));
        flips.append(flip);
      }
      footer.prepend(flips);
    }
    const remove = iconButton("trash", keyHint("delete","Delete"));
    remove.dataset.key = "delete";
    remove.addEventListener("click", () => deleteSelection(app));
    footer.append(element("span", "grow"), remove);
    return footer;
  }

  /** The position in the state on the screen, and the normal position. */
  function positionSections(model: Card, single: boolean): HTMLElement[] {
    const ids = new Set(model.parts.map((part) => part.id));
    const currentParts = (): Part[] => app.doc.parts.filter((part) => ids.has(part.id));
    const out: HTMLElement[] = [];
    const position = section(element("h4", "", `Position in ${model.stateName}`));
    if (!single) position.append(element("p", "note above", `For ${model.title}.`));
    position.append(seg(`Position in ${model.stateName}`, model.positions.map((choice) => ({
      id: choice.id!, label: choice.label, role: choice.role, current: choice.current,
      help: choice.current ? `Position: ${choice.label}` : `Position: change to ${choice.label}`,
    })), (id) => host.tell(setPositions(app, currentParts(), () => id)), "position"));
    if (!model.positions.some((choice) => choice.current)) {
      position.append(element("p", "note", "The selected parts have different positions. A choice here sets all of them."));
    }
    if (model.follow !== "default") {
      const line = element("p", "note", `${model.followText}. `);
      if (model.follow !== "follows") {
        const follow = button("link", `Follow ${app.states[0]!.name}`, "Remove the position that this state sets. The part then has the position of the first state.");
        follow.dataset.key = "follow";
        follow.addEventListener("click", () => followAgain(app, currentParts()));
        line.append(follow);
      }
      position.append(line);
    }
    out.push(position);
    if (model.normal) {
      const title = model.parts.every(p => partOptions(p.type,app.doc).includes("normal")) ? controls.normal : "Normal position";
      const normal = section(element("h4", "", title));
      normal.append(seg(title, model.normal.map((choice) => ({
        id: choice.id ?? "", label: choice.label, current: choice.current, help: `${title}: ${choice.label}`,
      })), (id) => setNormalPosition(app, currentParts(), id === "" ? null : id), "normal"));

      out.push(normal);
    }
    return out;
  }

  function nameSection(): HTMLElement[] {
    const choices = nameChoices(app);
    if (!choices.length) return [];
    const box = section(element("h4", "", controls.namePosition),
      seg(controls.namePosition, choices, id => setNameSide(app, id as NameSide), "name-position"));
    box.classList.add("name-position");
    if (!choices.some(c => c.current)) box.append(element("p", "note", "The selected parts have different name positions. A choice here sets all of them."));
    return [box];
  }

  function endRow(end: EndInfo): HTMLElement {
    const label = element("span", "", end.text);
    if (end.loose) label.prepend(element("i", "warn-dot loose-end-dot"));
    const detail = element("span", "end muted", end.detail);
    if (end.part === null) {
      const row = element("div", "r");
      row.append(label, detail);
      return row;
    }
    const id = end.part;
    const row = button("", "", `Go to ${end.text} and select it`);
    row.dataset.key = `end ${end.which}`;
    row.append(label, detail);
    row.addEventListener("click", () => showItem(app, host.page, id));
    return row;
  }

  function pipeRate(id: string) {
    const known = pageRates(app.file(),app.stateId);
    return {own:flowEntry(app.state.flows,id),rate:flowRateOf(app.states,app.stateId,id),
      calculated:known?.rates[id],unit:known?.units[id],display:rateUnits()};
  }

  function rateField(id: string) {
    const {own,rate,calculated,unit,display} = pipeRate(id), state = app.state, loads = app.loads;
    const title = "Flow rate in "+state.name, label = element("label","lab",title);
    const save = (value?: string) => {
      if (loads !== app.loads || state.id !== app.stateId || !findLine(app.doc,id)) return "Select the pipe again.";
      if (value === undefined && !flowEntry(app.state.flows,id) && flowEntry(app.states[0]?.flows,id))
        return `Remove the inherited rate in ${app.states[0]!.name}.`;
      app.commitStates(setFlowRate(app.states,state.id,id,value));
    };
    const control = unitControl("flow",title,rate ? readFlowRate(rate) : undefined,DEFAULT_ATMOSPHERE_PSIA,
      value => save(value && writeValue(value)),parseFlowRate);
    label.htmlFor = control.field.id;
    const remove = button("link","Remove flow rate");
    remove.disabled = !own;
    remove.addEventListener("click",() => save());
    const box = section(label,control.node);
    box.className = "drawing-properties";
    box.dataset.owner = JSON.stringify(["rate",loads,id,state.id,state.name]);
    if (!own && rate) box.append(element("p","note","Same as "+app.states[0]!.name));
    if (!rate && calculated && unit)
      box.append(element("p","note",`Calculated from the other pipes: ${rateText(calculated,unit,display)}.`));
    box.append(remove);
    return box;
  }

  function fillPanel(model: Panel): void {
    const clear = (): void => app.select([]);
    const scroll = element("div", "scroll");
    const header = head(model.title, model.sub, "Close (Esc)", clear);
    side.append(header, scroll);
    if (model.kind === "part" || model.kind === "several" || model.kind === "note") {
      const tools = sectionTools(app);
      if (tools.childElementCount) scroll.append(tools);
    }
    switch (model.kind) {
      case "section": scroll.append(sectionPanel(app,model.section)); side.append(foot(false)); break;
      case "note": scroll.append(noteProperties(app,model.note)); side.append(foot(false)); break;
      case "part": {
        const partId = model.part.id;
        nameHead(model, header);
        let hardware: HTMLElement | undefined;
        if (model.card) {
          const [position, normal] = positionSections(model.card, true);
          if (model.others.length > 0) {
            position!.append(rows(...model.others.map((row) => {
              const node = button("", "", `Change to ${row.next.label.toLowerCase()} in ${row.name}. The drawing stays in ${model.card!.stateName}.`);
              node.dataset.key = `state ${row.id}`;
              const end = element("span", "end");
              end.append(swatch(row.position.role), row.position.label);
              node.append(element("span", "second name", row.name), end);
              node.addEventListener("click", () => {
                const part = findPart(app.doc, partId);
                if (!part) return;
                const changed = switchPositionIn(app, row.id, part);
                if (!changed) return;
                app.message(changed.text);
                host.tell(changed.also);
              });
              return node;
            })), element("p", "note", `A click on another state changes the position in that state. The drawing stays in ${model.card.stateName}.`));
          }
          scroll.append(position!);
          hardware = normal;
        }
        const heading = element("h4", "", "Connected to");
        heading.append(element("span", "count", model.ports));
        const links = section(heading);
        if (model.links.length === 0) links.append(element("p", "note above", "No line joins this part to another part yet. Drag from a dot of the part to draw a line."));
        else links.append(rows(...model.links.map((link) => {
          const node = button("", "", `Go to ${link.label} and select it. A line joins it to the port "${link.port}" of this part.`);
          const id = link.part.id;
          if (app.focus && !findPart(app.canvasDoc,id)) node.disabled = true;
          node.dataset.key = `link ${id}`;
          const end = element("span", "end muted");
          if (link.fluid) { const dot = fluidSwatch(fluidColour(link.fluid)); dot.title = link.fluid.name; end.append(dot); }
          end.append(link.type);
          node.append(element("span", "name", link.label), end);
          node.addEventListener("click", () => showItem(app, host.page, id));
          return node;
        })));
        if (builtInType(model.part.type,app.doc)==="off-page-connector") scroll.append(parentPortField(app,model.part.id,"connector",model.part.parentPort));
        scroll.append(...partProperties(app,host.page,model.part,values.node));
        scroll.append(...nameSection(), locationFields(app, model.part));
        if (hardware) scroll.append(hardware);
        scroll.append(links);
        const footer = foot(true), edit = button("text","Edit symbol");
        edit.dataset.key = "edit-symbol";
        edit.addEventListener("click",() => {
          const part = findPart(app.doc,partId);
          if (part) void openSymbol(app,part.type,() => side.querySelector<HTMLElement>('[data-key="edit-symbol"]')?.focus());
        });
        footer.append(edit);
        side.append(footer);
        break;
      }
      case "line": {
        const lineId = model.line.id;
        const label = element("label", "lab", "Fluid");
        const choice = button("field fluid-choice", "");
        choice.id = "line-fluid";
        label.htmlFor = choice.id;
        choice.dataset.key = "fluid";
        choice.title = "The fluid in this line. Every line that is connected to this line gets the same fluid. A tank stops the change.";
        const current = model.fluids.find((f) => f.current)!;
        const dot = (id: string) => fluidSwatch(fluidColour(app.fluids.find((f) => f.id === id)));
        choice.append(dot(current.id), current.label);
        choice.setAttribute("aria-label", `Fluid: ${current.label}`);
        choice.setAttribute("aria-haspopup", "menu");
        choice.setAttribute("aria-expanded", "false");
        choice.addEventListener("click", () => openMenu({
          anchor: choice, side: "below", width: choice.offsetWidth, label: "Fluid",
          fill(node, menu) {
            const line = findLine(app.doc, lineId);
            if (!line) return;
            for (const fluid of fluidChoices(app, line)) {
              const item = menuLine(fluid.label);
              item.prepend(dot(fluid.id));
              item.setAttribute("role", "menuitemradio");
              item.setAttribute("aria-checked", String(fluid.current));
              item.addEventListener("click", () => {
                menu.close(true);
                const change = chooseFluid(app, lineId, fluid.id);
                fluidSaid?.close();
                fluidSaid = change && { current: change.current, close: host.notice(change.text, { ms: UNDO_MS, action: { label: "Undo", run: () => change.undo() } }).close };
              });
              node.append(item);
            }
          },
        }));
        scroll.append(section(label, choice, element("p", "note", "The parts on the line take the first letter of their names from the fluid.")));
        scroll.append(rateField(lineId),values.node, section(element("h4", "", "Ends"), rows(...model.ends.map(endRow))));
        for (const which of ["from","to"] as const) {
          const exit = focusSource(app.canvasDoc)?.exits.get(lineId);
          if (exit && which !== exit.which) continue;
          const end=model.line[which];
          if (!("point" in end)) continue;
          const label = element("label", "", which === "from" ? "From end" : "To end");
          const select = element("select","field");
          label.htmlFor = select.id = "line-"+which+"-use";
          select.dataset.key = which + "-end-use";
          for (const [value, text] of [["","Not finished"],["supply","Supply"],["drain","Drain"]] as const)
            select.add(new Option(text, value));
          select.value = end.use ?? "";
          select.addEventListener("change", () => {
            const line = findLine(app.editDoc, lineId)!;
            const use = select.value === "supply" || select.value === "drain" ? select.value : null;
            app.commit(replaceLine(app.editDoc, withEndUse(line, which, use)));
          });
          scroll.append(section(label,select), parentPortField(app,lineId,which,end.parentPort));
        }
        const route = button("btn wide", "Use the automatic route", model.automatic ? "This line already has the automatic route." : "Remove the corners that you made. FluidDraw finds the route again.");
        route.dataset.key = "auto-route";
        route.disabled = model.automatic;
        route.addEventListener("click", () => { autoRoute(app, [lineId]); });
        scroll.append(section(
          element("h4", "", "Route"),
          element("p", "note above", model.automatic ? "FluidDraw finds the route of this line." : "This line has corners that you made."),
          route,
        ));
        const footer = foot(false), copy = button("btn", "Copy line data", keyHint("copy-line-data","Copy size, material and pressure rating to other lines"));
        copy.dataset.key = "copy-line-data";
        copy.addEventListener("click", () => startCopy(app));
        footer.prepend(copy);
        side.append(footer);
        break;
      }
      case "junction":
        scroll.remove();
        side.append(foot(false));
        break;
      case "several": {
        const tanks = app.doc.parts.filter(p => app.selection.has(p.id) && builtInType(p.type,app.doc) === "tank");
        if (tanks.length === app.selection.size) scroll.append(levelFields(app,tanks));
        if (model.card) scroll.append(...positionSections(model.card, false));
        if (!values.node.hidden) scroll.append(values.node);
        scroll.append(...nameSection());
        if (model.ownRoute) {
          const route = button("btn wide", "Use the automatic route", "Remove the corners that you made in the selected lines.");
          route.dataset.key = "auto-route";
          route.addEventListener("click", () => { autoRoute(app, app.selected().lines); });
          scroll.append(section(element("h4", "", "Route"), route));
        }
        if (!scroll.hasChildNodes()) scroll.append(section(element("p", "second", "The selected items share no settings. You can move, turn or delete them together.")));
        side.append(foot(model.turn));
        break;
      }
    }
  }

  function fillCompare(model: Comparison): void {
    const count = model.differences.length + model.rates.length;
    const title = model.rates.length ? `${count} ${count === 1 ? "change" : "changes"}`
      : count === 0 ? "No part changes" : `${count} ${count === 1 ? "part changes" : "parts change"}`;
    const scroll = element("div", "scroll");
    side.append(head(title, `${model.from.name} to ${model.to.name}`, "Stop the comparison (Esc)", () => { endCompare(app); }), scroll);
    if (count === 0) { scroll.append(section(element("p", "second", "These states are the same."))); return; }
    if (model.rates.length) scroll.append(section(element("h4","","Flow rates"),rows(...model.rates.map(({line,from,to}) => {
      const node = button("","","Show this pipe in the middle of the drawing and select it");
      node.dataset.key = "change "+line;
      node.append(element("span","name","Pipe "+line),element("span","end",from+" to "+to));
      node.addEventListener("click",() => showItem(app,host.page,line));
      return node;
    }))));
    if (model.differences.length) scroll.append(section(rows(...model.differences.map((difference) => {
      const node = button("", "", "Show this part in the middle of the drawing and select it");
      const id = difference.part.id;
      node.dataset.key = `change ${id}`;
      const end = element("span", "end");
      end.append(swatch(difference.from.role), difference.from.label, element("span", "muted", "to"), swatch(difference.to.role), difference.to.label);
      node.append(element("span", "name", partLabel(app.doc, app.names, difference.part)), end);
      node.addEventListener("click", () => showItem(app, host.page, id));
      return node;
    }))));
  }

  function sectionBounds(id: string) {
    const info = sectionLayout(app.doc).sections.get(id), box = findPart(app.canvasDoc,id);
    return box ? partBounds(box,app.canvasDoc) : info ? visibleFootprint(app.canvasDoc,info) : null;
  }

  /** The panel can open over a part of the drawing. The drawing then moves so that the selected item stays visible. */
  function keepClear(model: Panel): void {
    const id = model.kind === "part" ? model.part.id : model.kind === "note" ? JSON.stringify(model.note) : model.kind === "section" ? model.section.id : null;
    if (id === null || id === cleared || app.busy) return;
    cleared = id;
    if (app.keepSelectionView) return;
    const bounds = model.kind === "part" ? partBounds(findPart(app.canvasDoc,model.part.id) ?? model.part,app.canvasDoc) :
      model.kind === "note" ? noteBounds(model.note) : model.kind === "section" ? sectionBounds(model.section.id) : null;
    if (!bounds) return;
    const box = side.getBoundingClientRect();
    const next = clearOf(app.view, bounds, { x: box.left, y: box.top, w: box.width, h: box.height });
    if (next !== app.view) glide(app,next,host.page.size());
  }

  app.draw(afterPanelClick([side], () => {
    if (app.revisionPanel || app.childPath.length || selectedUse(app)) { values.close(); key = ""; return; }
    const compared = comparison(app);
    const model = compared ? null : panel(app);
    if (!compared && !model) {
      clearOffers();
      values.close();
      // A button of the panel must not keep the focus when the panel goes away.
      focusIn(side)?.blur();
      side.hidden = true;
      key = "";
      cleared = "";
      return;
    }
    if (!compared) values.update();
    // The value list updates its own rows. Only rebuild the surrounding panel when its content changes.
    const tankView = model?.kind === "part" && model.part.type === "tank"
      ? [app.style,options.get().units,app.doc.library?.symbols.some(s => s.type === "tank" && s.style === "custom")] : null;
    const levels = app.state.levels || app.states[0]?.levels
      ? [...app.selection].map(id => [app.state.levels?.[id],app.states[0]?.levels?.[id]]) : null;
    const details = model?.kind === "section" ? app.doc : undefined;
    const sectionChanged = sectionDoc !== details;
    const next = JSON.stringify(compared
      ? ["compare", compared.from.name, compared.to.name, compared.rates, compared.differences.map((d) => [d.part.id, d.text])]
      : [details ? model?.kind : model, details ? undefined : app.doc.sections, tankView, levels, nameChoices(app).find(c => c.current)?.id, options.get().bindings, model?.kind==="line" ? [model.line.from,model.line.to,pipeRate(model.line.id)] : model?.kind==="part" ? model.part.parentPort : undefined, ...(model?.kind === "part" ? [model.part.at,model.part.mirrored,model.part.tank,model.part.symbolSize,model.part.visibleLength,model.part.connectorName,connectorPartners(app.doc,model.part).map(p => p.id)] : []), [...app.selection], app.fluids, app.loads, app.state.name, app.states[0]!.name], (field, value) =>
        field === "parts" && Array.isArray(value) ? value.map((part: Part) => part.id)
        : (field === "part" || field === "line") && value && typeof value === "object" ? value.id : value);
    if (next !== key || sectionChanged) {
      const active = document.activeElement;
      if (model?.kind === "section" && active instanceof HTMLInputElement && active.dataset.section === model.section.id &&
        active.value !== active.defaultValue) return;
      sectionDoc = details;
      const name = side.querySelector<HTMLInputElement>(".name-field");
      if (name && name === document.activeElement && model?.kind === "part" && name.dataset.part === model.part.id) return;
      if (compared) values.close();
      key = next;
      const scroll = side.querySelector(".scroll")?.scrollTop ?? 0;
      keepFocus(side, () => {
        const previous = [...side.children];
        const properties = [...side.querySelectorAll<HTMLElement>(".drawing-properties")];
        if (compared) fillCompare(compared); else fillPanel(model!);
        const updated = [...side.querySelectorAll<HTMLElement>(".drawing-properties")].filter(node => !properties.includes(node));
        for (const [index, old] of properties.entries()) if (updated[index]) keepPropertyControl(old,updated[index]);
        for (const child of previous) child.remove();
      });
      const again = side.querySelector(".scroll");
      if (again) again.scrollTop = scroll;
    }
    side.hidden = false;
    if (model) keepClear(model); else cleared = "";
  }));
}
