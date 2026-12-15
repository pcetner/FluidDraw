// The drawing tabs and the menu under the plus button.
import { afterPanelClick, button, byId, element, focusIn } from "./dom";
import { iconButton } from "./icons";
import { keyText } from "./options";
import { menuLine, openMenu } from "./overlay-ui";
import type { Tab, Tabs } from "./tabs";

export function installTabs(tabs: Tabs, newDrawing: () => void, openFile: () => void): void {
  const list = byId("drawing-tabs"), plus = byId("add-tab");
  const current = () => list.querySelector<HTMLElement>('[aria-selected="true"]');
  const reveal = () => current()?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });

  // If a save refused the click, the keyboard still belongs to the open tab.
  async function click(action: Promise<void>): Promise<void> {
    await action;
    if (focusIn(list)) current()?.focus();
  }

  function control(t: Tab, index: number): HTMLElement {
    const active = t === tabs.active, label = tabs.label(t);
    const row = element("div", "drawing-tab");
    row.setAttribute("role", "presentation");
    const open = button("", label.name, label.title);
    open.setAttribute("role", "tab");
    open.setAttribute("aria-selected", String(active));
    open.tabIndex = active ? 0 : -1;
    open.addEventListener("click", () => { void click(tabs.open(t.drawingId, t.sectionId)); });
    open.addEventListener("keydown", e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // Backspace deletes the selected parts elsewhere on the page. Here it does nothing, and a held key closes one tab only.
      if (e.key === "Backspace" || e.key === "Delete" && e.repeat) { /* handled */ }
      else if (e.key === "Delete") void tabs.close(t);
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const n = tabs.list.length, step = e.key === "ArrowRight" ? 1 : -1;
        const next = tabs.list[(index + step + n) % n]!;
        void tabs.open(next.drawingId, next.sectionId);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    });
    row.append(open);
    if (tabs.list.length > 1) {
      const close = iconButton("close", "Close tab for " + label.title);
      close.tabIndex = -1;
      close.addEventListener("click", () => { void click(tabs.close(t)); });
      row.append(close);
      row.addEventListener("mousedown", e => { if (e.button === 1) e.preventDefault(); });
      row.addEventListener("auxclick", e => { if (e.button === 1) { e.preventDefault(); void tabs.close(t); } });
    }
    return row;
  }

  let shown = "";
  tabs.changed = afterPanelClick([list], () => {
    const key = JSON.stringify([tabs.active?.key, tabs.list.map(t => [t.key, tabs.label(t)])]);
    if (key === shown) return;
    shown = key;
    const focus = focusIn(list);
    list.replaceChildren(...tabs.list.map(control));
    if (focus) current()?.focus({ preventScroll: true });
    reveal();
  });
  new ResizeObserver(reveal).observe(list);
  list.addEventListener("wheel", e => {
    if (e.ctrlKey || list.scrollWidth <= list.clientWidth) return;
    e.preventDefault();
    list.scrollLeft += e.deltaY || e.deltaX;
  }, { passive: false });

  plus.addEventListener("click", () => {
    openMenu({
      anchor: plus, side: "below", width: 260, label: "Open in a new tab",
      fill(node, menu) {
        node.classList.add("tab-menu");
        const rows = tabs.drawings.rows().filter(row => row.readable && (!row.open || tabs.active?.sectionId));
        for (const row of rows) {
          const item = menuLine(row.title, { icon: "file", key: row.id, help: row.title });
          item.addEventListener("click", () => { menu.close(true); void tabs.open(row.id); });
          node.append(item);
        }
        if (rows.length) node.append(element("hr"));
        const add = menuLine("New drawing", { icon: "plus" });
        add.addEventListener("click", () => { menu.close(true); newDrawing(); });
        const file = menuLine("Open file", { icon: "open", keys: keyText("open") });
        file.addEventListener("click", () => { menu.close(true); openFile(); });
        node.append(add, file);
      },
    });
  });
}
