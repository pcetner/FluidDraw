// The choice of the symbol style of the drawing. Nothing here knows the
// markup of the page, so the control can move to another place and tests can
// run the choice.

import type { StyleId } from "../core/model";
import { findStyle, styles } from "../core/parts";
import type { App } from "./app";

/** One style as a list shows it. */
export interface StyleChoice {
  readonly id: StyleId;
  /** The name on the page, for example "ISO 1219". */
  readonly name: string;
  /** What the style is for, in a few words. */
  readonly about: string;
  /** True for the style of the open drawing. */
  readonly current: boolean;
}

/** The styles that the drawing can have, in the order of a list. */
export function styleChoices(app: App): StyleChoice[] {
  return styles.map((style) => ({ ...style, current: style.id === app.style }));
}

/**
 * Give the drawing another symbol style, as one undo step. Every part keeps
 * its ports, its position and its lines. Returns false, and changes nothing,
 * for the style that the drawing has or for a style that FluidDraw does not have.
 */
export function chooseStyle(app: App, id: string): boolean {
  const style = findStyle(id);
  if (!style || style.id === app.style) return false;
  app.commitStyle(style.id);
  return true;
}
