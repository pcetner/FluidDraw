import type { Level } from "../core/levels";
import { endLevel, levelAt } from "../core/levels";
import { animationFactor } from "./options";

interface Track {
  node: SVGGElement;
  key: string;
  value: Level;
  start: number;
  previous: number;
  bottom: number;
  height: number;
}

/** Tracks live across symbol replacement. Animation frames touch only the liquid groups. */
export class TankMotion {
  private tracks = new Map<string,Track>();
  private frame = 0;
  private motion = matchMedia("(prefers-reduced-motion: reduce)");
  private drawing?: number;

  constructor() {
    this.motion.addEventListener("change",() => this.draw(performance.now()));
  }

  sync(layer: SVGGElement, state: string, drawing: number, replay: number) {
    if (this.drawing !== drawing) this.tracks.clear();
    this.drawing = drawing;
    const now = performance.now(), next = new Map<string,Track>();
    for (const node of layer.querySelectorAll<SVGGElement>("[data-level-path]")) {
      const data = node.dataset, path = data.levelPath!, old = this.tracks.get(path);
      const key = JSON.stringify([state,replay,data.levelState,data.levelValue]);
      if (old?.key === key) next.set(path,{...old,node,bottom:Number(data.levelBottom),height:Number(data.levelHeight)});
      else {
        const value = JSON.parse(data.levelValue!) as Level;
        const previous = old ? levelAt(old.value,old.previous,(now-old.start)/1000).percent
          : typeof value === "number" ? value : value.from;
        next.set(path,{node,key,value,start:now,previous,bottom:Number(data.levelBottom),height:Number(data.levelHeight)});
      }
    }
    this.tracks = next;
    this.draw(now);
  }

  private draw(now: number) {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    let moving = false;
    for (const t of this.tracks.values()) {
      if (animationFactor() === 0) {t.previous=endLevel(t.value); t.start=-Infinity;}
      const sample = levelAt(t.value,t.previous,(now-t.start)/1000);
      if (String(sample.percent) !== t.node.dataset.levelPercent) {
        t.node.dataset.levelPercent = String(sample.percent);
        t.node.setAttribute("visibility",sample.percent === 0 ? "hidden" : "visible");
        t.node.setAttribute("transform",`translate(0 ${t.bottom-t.height*sample.percent/100})`);
      }
      moving ||= sample.moving;
    }
    if (moving) this.frame = requestAnimationFrame(time => this.draw(time));
  }
}
