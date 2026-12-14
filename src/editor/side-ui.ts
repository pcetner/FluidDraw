// The panel on the right side. It appears when something is selected and
// shows the properties of the selection: of one part, of one line, or what
// several items share. While the page compares two states, it lists the
// parts that change. The content comes from selection-actions.ts and
// state-actions.ts. This file only makes the markup.

import type { Part } from "../core/model";
import { findPart } from "../core/model";
import { partBounds } from "../core/geometry";
import { deleteSelection, showItem, turnSelection } from "./actions";
import type { Page } from "./actions";
import type { App } from "./app";
import { button, byId, element, focusIn, keepFocus } from "./dom";
import { iconButton } from "./icons";
import { TIGHT, clearOf } from "./layout";
import { seg } from "./overlay-ui";
import type { EndInfo, Panel } from "./selection-actions";
import { autoRoute, panel } from "./selection-actions";
import type { AlsoChanged, Card, Comparison } from "./state-actions";
import { comparison, endCompare, followAgain, setNormalPosition, setPositions, switchPositionIn } from "./state-actions";

/** What the panel needs from the rest of the page. */
export interface SideHost {
  readonly page: Page;
  /** Tell the user that a change of the Default State also changed other states. */
  tell(change: AlsoChanged | null): void;
}

const section = (...nodes: (Node | string)[]): HTMLElement => { const node = element("section"); node.append(...nodes); return node; };
const rows = (...items: HTMLElement[]): HTMLElement => {
  const list = element("ul", "rows");
  list.append(...items.map((item) => { const li = element("li"); li.append(item); return li; }));
  return list;
};
const swatch = (role: string | null): Node => (role ? element("i", `sw ${role}`) : document.createTextNode(""));

export function installSide(app: App, host: SideHost): void {
  const side = byId("side");
  let key = "";
  /** The selection that the panel last moved the drawing for, in a narrow window. */
  let cleared = "";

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

  function foot(turn: boolean): HTMLElement {
    const footer = element("footer");
    if (turn) {
      const left = iconButton("turnl", "Turn left ( [ )"), right = iconButton("turnr", "Turn right ( ] )");
      left.dataset.key = "turn-left";
      right.dataset.key = "turn-right";
      left.addEventListener("click", () => turnSelection(app, -90));
      right.addEventListener("click", () => turnSelection(app, 90));
      footer.append(left, right);
    }
    const remove = iconButton("trash", "Delete (Delete)");
    remove.dataset.key = "delete";
    remove.addEventListener("click", () => deleteSelection(app));
    footer.append(element("span", "grow"), remove);
    return footer;
  }

  /** The position in the state on the screen, and the normal position. */
  function positionSections(model: Card, single: boolean): HTMLElement[] {
    const parts: readonly Part[] = model.parts;
    const out: HTMLElement[] = [];
    const position = section(element("h4", "", `Position in ${model.stateName}`));
    if (!single) position.append(element("p", "note above", `For ${model.title}.`));
    position.append(seg(`Position in ${model.stateName}`, model.positions.map((choice) => ({
      id: choice.id!, label: choice.label, role: choice.role, current: choice.current,
      help: choice.current ? `Position: ${choice.label}` : `Position: change to ${choice.label}`,
    })), (id) => host.tell(setPositions(app, parts, () => id)), "position"));
    if (!model.positions.some((choice) => choice.current)) {
      position.append(element("p", "note", "The selected parts have different positions. A choice here sets all of them."));
    }
    if (model.follow !== "default") {
      const line = element("p", "note", `${model.followText}. `);
      if (model.follow !== "follows") {
        const follow = button("link", `Follow ${app.states[0]!.name}`, "Remove the position that this state sets. The part then has the position of the first state.");
        follow.dataset.key = "follow";
        follow.addEventListener("click", () => followAgain(app, parts));
        line.append(follow);
      }
      position.append(line);
    }
    out.push(position);
    if (model.normal) {
      const normal = section(element("h4", "", "Normal position"));
      normal.append(seg("Normal position", model.normal.map((choice) => ({
        id: choice.id ?? "", label: choice.label, current: choice.current, help: `Normal position: ${choice.label}`,
      })), (id) => setNormalPosition(app, parts, id === "" ? null : id), "normal"));
      normal.append(element("p", "note", "The position of the hardware with no signal and no power. It is the same in every state."));
      out.push(normal);
    }
    return out;
  }

  function endRow(end: EndInfo): HTMLElement {
    const label = element("span", "", end.text);
    if (end.loose) label.prepend(element("i", "warn-dot"));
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

  function fillPanel(model: Panel): void {
    const clear = (): void => app.select([]);
    const scroll = element("div", "scroll");
    side.append(head(model.title, model.sub, "Close (Esc)", clear), scroll);
    switch (model.kind) {
      case "part": {
        const part = model.part;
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
                const changed = switchPositionIn(app, row.id, part);
                if (!changed) return;
                app.message(changed.text);
                host.tell(changed.also);
              });
              return node;
            })), element("p", "note", `A click on another state changes the position in that state. The drawing stays in ${model.card.stateName}.`));
          }
          scroll.append(position!);
          if (normal) scroll.append(normal);
        }
        const links = section(element("h4", "", "Connected to"));
        if (model.links.length === 0) links.append(element("p", "note above", "No line joins this part to another part yet. Drag from a dot of the part to draw a line."));
        else links.append(rows(...model.links.map((link) => {
          const node = button("", "", `Go to ${link.label} and select it`);
          node.dataset.key = `link ${link.part.id}`;
          node.append(element("span", "", link.label), element("span", "end muted", `From port ${link.port}`));
          node.addEventListener("click", () => showItem(app, host.page, link.part.id));
          return node;
        })));
        scroll.append(links);
        side.append(foot(true));
        break;
      }
      case "line": {
        scroll.append(section(element("h4", "", "Ends"), rows(...model.ends.map(endRow))));
        const route = button("btn wide", "Use the automatic route", model.automatic ? "This line already has the automatic route." : "Remove the corners that you made. FluidDraw finds the route again.");
        route.dataset.key = "auto-route";
        route.disabled = model.automatic;
        route.addEventListener("click", () => { autoRoute(app, [model.line.id]); });
        scroll.append(section(
          element("h4", "", "Route"),
          element("p", "note above", model.automatic ? "FluidDraw finds the route of this line." : "This line has corners that you made."),
          route,
        ));
        side.append(foot(false));
        break;
      }
      case "junction":
        scroll.remove();
        side.append(foot(false));
        break;
      case "several": {
        if (model.card) scroll.append(...positionSections(model.card, false));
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
    const count = model.differences.length;
    const title = count === 0 ? "No part changes" : `${count} ${count === 1 ? "part changes" : "parts change"}`;
    const scroll = element("div", "scroll");
    side.append(head(title, `${model.from.name} to ${model.to.name}`, "Stop the comparison (Esc)", () => { endCompare(app); }), scroll);
    if (count === 0) { scroll.append(section(element("p", "second", "The two states are the same."))); return; }
    scroll.append(section(rows(...model.differences.map((difference) => {
      const node = button("", "", "Show this part in the middle of the drawing and select it");
      node.dataset.key = `change ${difference.part.id}`;
      const end = element("span", "end");
      end.append(swatch(difference.from.role), difference.from.label, element("span", "muted", "to"), swatch(difference.to.role), difference.to.label);
      node.append(element("span", "name", difference.text.slice(0, difference.text.indexOf(":"))), end);
      node.addEventListener("click", () => { if (findPart(app.doc, difference.part.id)) showItem(app, host.page, difference.part.id); });
      return node;
    }))));
  }

  /** In a narrow window the panel covers a part of the drawing. The drawing moves so that the selected item stays visible. */
  function keepClear(model: Panel): void {
    const id = model.kind === "part" ? model.part.id : null;
    if (id === null || id === cleared || app.busy) return;
    cleared = id;
    if (host.page.size().w >= TIGHT) return;
    const part = findPart(app.doc, id);
    if (!part) return;
    const box = side.getBoundingClientRect();
    const next = clearOf(app.view, partBounds(part), { x: box.left, y: box.top, w: box.width, h: box.height });
    if (next !== app.view) { app.view = next; app.invalidate(); }
  }

  app.draw(() => {
    const compared = comparison(app);
    const model = compared ? null : panel(app);
    if (!compared && !model) {
      // A button of the panel must not keep the focus when the panel goes away.
      focusIn(side)?.blur();
      side.hidden = true;
      key = "";
      cleared = "";
      return;
    }
    const next = JSON.stringify(compared
      ? ["compare", compared.from.name, compared.to.name, compared.differences.map((d) => [d.part.id, d.text])]
      : [model, app.state.name, app.states[0]!.name]);
    if (next !== key) {
      key = next;
      const scroll = side.querySelector(".scroll")?.scrollTop ?? 0;
      keepFocus(side, () => {
        side.replaceChildren();
        if (compared) fillCompare(compared); else fillPanel(model!);
      });
      const again = side.querySelector(".scroll");
      if (again) again.scrollTop = scroll;
    }
    side.hidden = false;
    if (model) keepClear(model); else cleared = "";
  });
}
