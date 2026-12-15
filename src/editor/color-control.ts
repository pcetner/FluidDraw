import { cssToken, drawingColor, hexColor, hues, resolveColor } from "../core/drawing-colors";
import { button, element } from "./dom";
import "./drawing-controls.css";

const recentKey = "fluiddraw-recent-colors";
function recent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(recentKey) ?? "[]");
    return Array.isArray(list) ? list.filter(v => typeof v === "string" && drawingColor.test(v)).slice(0,7) : [];
  } catch { return []; }
}
const titleCase = (name: string) => name.charAt(0).toUpperCase()+name.slice(1);
const nameOf = (v: string) => v === "ink" ? "Same as drawing lines" : v === "none" ? "No fill"
  : v === "" ? "Automatic" : titleCase(v.replace(/^(tint|line)-/,""));
const paint = (v: string) => v === "ink" ? cssToken("ink") : v === "none" ? "transparent" : resolveColor(v);

interface Options {
  fill?: boolean;
  read(): string;
  save(value: string): void;
  /** Scoped rule for the drawing item. A preview never enters the undo history. */
  rule(cssColor: string): string;
  displayPaint?(value: string): string;
  automatic?(): string;
}

export function colorControl(label: string, options: Options) {
  const node = element("div","drawing-color"), trigger = button("btn color-trigger");
  const sample = element("i","color-chip"), name = element("span");
  const hex = element("input","field color-hex"), preview = element("style");
  hex.placeholder = "#3978af";
  hex.spellcheck = false;
  hex.maxLength = 7;
  const pop = element("div","color-pop");
  pop.popover = "auto";
  pop.tabIndex = -1;
  pop.setAttribute("role","dialog");
  trigger.setAttribute("aria-haspopup","dialog");
  trigger.popoverTargetElement = pop;
  trigger.append(sample,name);
  node.append(trigger,pop,preview);

  const css = (v: string) => v ? paint(options.displayPaint?.(v) ?? v) : options.automatic?.() ?? cssToken("ink");
  const show = (v: string) => { preview.textContent = options.rule(css(v)); sample.style.background = css(v); };
  function sync(title = label) {
    label = title;
    const v = options.read();
    trigger.setAttribute("aria-label","Choose "+title.toLowerCase());
    hex.setAttribute("aria-label",title);
    pop.setAttribute("aria-label",title+" choices");
    sample.style.background = css(v);
    name.textContent = nameOf(v);
    if (document.activeElement !== hex) hex.value = hexColor.test(v) ? v : "";
  }
  function cancel() { preview.textContent = ""; sync(); }
  function save(v: string) {
    if (pop.matches(":popover-open")) pop.hidePopover();
    if (drawingColor.test(v)) {
      try { localStorage.setItem(recentKey,JSON.stringify([v,...recent().filter(c => c !== v)].slice(0,7))); } catch { /* Storage is optional. */ }
    }
    cancel();
    if (options.read() !== v) options.save(v);
    sync();
  }
  hex.addEventListener("input",() => {
    const valid = hexColor.test(hex.value);
    hex.setCustomValidity(valid ? "" : "Enter a three-digit or six-digit hex color.");
    if (valid) show(hex.value); else cancel();
  });
  hex.addEventListener("change",() => { if (hex.reportValidity()) save(hex.value); else cancel(); });
  hex.addEventListener("keydown",e => {
    if (e.key !== "Escape") return;
    e.stopPropagation(); e.preventDefault();
    hex.value = hexColor.test(options.read()) ? options.read() : "";
    hex.setCustomValidity(""); cancel();
  });
  function fillPopover() {
    const theme = element("div","color-row"), used = element("div","color-row");
    const custom = element("input","color-native");
    custom.type = "color";
    custom.setAttribute("aria-label","Custom color");
    // The native input expects a six-digit literal, even for a theme color.
    const raw = getComputedStyle(sample).backgroundColor.match(/\d+/g);
    custom.value = raw?.length === 3 ? "#"+raw.map(n => Number(n).toString(16).padStart(2,"0")).join("") : "#3978af";
    let draft: string | undefined;
    const restore = () => { if (draft) show(draft); else cancel(); };
    function swatch(v: string, title: string) {
      const b = button("color-swatch","",title);
      b.setAttribute("aria-label",title);
      b.style.background = css(v);
      b.addEventListener("focus",() => show(v));
      b.addEventListener("blur",restore);
      b.addEventListener("pointerenter",() => show(v));
      b.addEventListener("pointerleave",restore);
      b.addEventListener("click",() => save(v));
      return b;
    }
    for (const hue of hues) theme.append(swatch((options.fill ? "tint-" : "line-")+hue,titleCase(hue)));
    for (const v of recent()) if (hexColor.test(v) || v.startsWith(options.fill ? "tint-" : "line-"))
      used.append(swatch(v,"Use "+nameOf(v)));
    const pick = element("label","color-custom","Custom color");
    pick.append(custom);
    const apply = button("btn","Use custom color");
    const update = () => { draft = custom.value; show(draft); };
    custom.addEventListener("input",update);
    custom.addEventListener("change",update);
    apply.addEventListener("click",() => save(custom.value));
    const special = options.fill ? "none" : "ink", reset = button("btn",nameOf(special));
    reset.addEventListener("focus",() => show(special));
    reset.addEventListener("blur",restore);
    reset.addEventListener("pointerenter",() => show(special));
    reset.addEventListener("pointerleave",restore);
    reset.addEventListener("click",() => save(special));
    pop.replaceChildren(theme,pick,apply);
    if (used.childElementCount) pop.append(element("span","lab","Recent colors"),used);
    const code = element("label","color-code","Color code");
    code.append(hex);
    pop.append(reset,code);
  }
  pop.addEventListener("beforetoggle",event => {
    // The window stays invisible until it has its place beside the button.
    pop.style.visibility = "hidden";
    if ((event as ToggleEvent).newState === "open") fillPopover(); else cancel();
  });
  pop.addEventListener("toggle",() => {
    if (!pop.matches(":popover-open")) { cancel(); return; }
    const box = trigger.getBoundingClientRect(), margin = 6;
    pop.style.left = Math.max(margin,Math.min(box.left,innerWidth-pop.offsetWidth-margin))+"px";
    const y = box.bottom+margin;
    pop.style.top = (y+pop.offsetHeight <= innerHeight ? y : Math.max(margin,box.top-pop.offsetHeight-margin))+"px";
    pop.style.visibility = "visible";
    pop.focus({preventScroll:true});
  });
  pop.addEventListener("keydown",e => {
    if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); pop.hidePopover(); trigger.focus(); }
  });
  sync();
  return {node,sync};
}
