// Click to connect. A click on a port, a junction or a loose end starts a
// pending connection, and the next click finishes it. Between the two clicks
// the line follows the pointer with no button held. The plans are those of the
// drag gestures. Nothing here touches the page, so tests can run it.

import type { Document, End } from "../core/model";
import { sameEnd } from "../core/connect";
import type { LineJoin, Refusal } from "../core/edit";
import { partPorts } from "../core/geometry";
import type { Overlay } from "./app";
import { noOverlay } from "./app";
import type { At, LinePlan, Planner } from "./drag-lines";
import { lineToMove, planConnect, planLooseEnd, reconnectPlan } from "./drag-lines";
import type { Hit, JunctionHit, LooseHit, PortHit } from "./hit";
import { hitTest } from "./hit";

/** A dot that a connection can start from. */
export type Dot = PortHit | JunctionHit | LooseHit;

/** A connection that waits for its second click. */
export interface Pending {
  /** The committed document at the first click. The connection ends when the document changes. */
  readonly doc: Document;
  /** The dot of the first click. */
  readonly start: Dot;
  /** What the line does with its free end at this pointer position. */
  plan(ctx: Planner, p: At): LinePlan;
}

/** The dot that a click on this hit starts a connection from, if it is one. */
export function dotOf(hit: Hit): Dot | null {
  return hit.kind === "port" || hit.kind === "junction" || hit.kind === "loose" ? hit : null;
}

const endOf = (dot: PortHit | JunctionHit): End =>
  (dot.kind === "port" ? { part: dot.part, port: dot.port } : { junction: dot.id });

/**
 * Start a connection from a dot of `doc`. A port or a junction draws a new
 * line. A loose end moves. The port of a one-port part that has its line moves
 * the far end of that line, because a one-port part keeps one line.
 */
export function startPending(doc: Document, start: Dot): Pending {
  if (start.kind === "loose") {
    return { doc, start, plan: (ctx, p) => planLooseEnd(ctx, doc, start.line, start.which, p) };
  }
  const from = endOf(start);
  const move = start.kind === "port" ? lineToMove(doc, { part: start.part, port: start.port }) : undefined;
  if (move) {
    return { doc, start, plan: reconnectPlan(doc, move.line, move.which, start.at) };
  }
  return { doc, start, plan: (ctx, p) => planConnect(ctx, doc, from, start.at, p) };
}

/** What the page shows for a pending connection, and what a click now would act on. */
export interface Look {
  /** The document to draw. Null: the committed document. */
  readonly preview: Document | null;
  /** The marks of the plan, and the port dots of every part. */
  readonly overlay: Overlay;
  /** True if the pointer is on the dot of the first click. */
  readonly onStart: boolean;
  readonly plan: LinePlan;
}

export function lookAt(ctx: Planner, pending: Pending, p: At): Look {
  const { doc, start } = pending;
  const hit = hitTest(doc, p.page, ctx.view.scale);
  // The port under the pointer is the target. Its hit zone can be wider than the reach of a line end.
  const plan = pending.plan(ctx, hit.kind === "port" ? { page: hit.at, alt: p.alt } : p);
  const target = plan.target;
  const onStart = start.kind === "loose"
    ? hit.kind === "loose" && hit.line === start.line && hit.which === start.which
    : (target.kind === "port" || target.kind === "junction") && sameEnd(target.end, endOf(start));
  const portDots = doc.parts.flatMap((part) => partPorts(part, doc).map((port) => ({
    at: port.at,
    hot: hit.kind === "port" && hit.part === part.id && hit.port === port.name,
  })));
  return {
    // On its own dot the connection changes nothing, so the committed document shows.
    preview: onStart ? null : plan.preview,
    overlay: { ...(onStart ? noOverlay : plan.overlay), portDots,
      portNames: hit.kind === "port" ? hit.part : hit.kind === "part" ? hit.id : undefined },
    onStart,
    plan,
  };
}

/** What the second click does. */
export type Outcome =
  /** The click connects. `doc` is the new document: one undo step. */
  | { readonly kind: "connect"; readonly doc: Document; readonly joins?: readonly LineJoin[] }
  /** The connection is refused, and stays pending. */
  | { readonly kind: "refuse"; readonly reason: Refusal }
  /** The click cannot connect here and says nothing. The connection stays pending. */
  | { readonly kind: "none" }
  /** The connection ends and the document does not change. */
  | { readonly kind: "cancel"; readonly onStart: boolean };

/**
 * A click connects to a port, a junction, a loose end or a line, as a drag
 * released there does. A click on the dot of the first click, or where the
 * line end has nothing to take, cancels: it never leaves a loose end.
 */
export function secondClick(ctx: Planner, pending: Pending, p: At): Outcome {
  const look = lookAt(ctx, pending, p);
  if (look.onStart) return { kind: "cancel", onStart: true };
  if (look.plan.target.kind === "point") return { kind: "cancel", onStart: false };
  const result = look.plan.commit();
  if (!result) return { kind: "none" };
  return result.ok ? { kind: "connect", doc: result.doc, joins: result.joins } : { kind: "refuse", reason: result.reason };
}
