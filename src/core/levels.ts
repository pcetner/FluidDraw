export type Level = number | {readonly from: number; readonly to: number; readonly seconds: number};

const percent = (n: unknown): n is number => typeof n === "number" && n >= 0 && n <= 100;

export function readLevel(value: unknown): Level {
  if (percent(value)) return value;
  if (value && typeof value === "object" && "from" in value && "to" in value && "seconds" in value) {
    const {from,to,seconds} = value;
    if (!percent(from) || !percent(to)) throw new Error("Use percentages from 0 to 100 for both levels.");
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0)
      throw new Error("Use a time greater than zero seconds.");
    if (Object.keys(value).length === 3) return {from,to,seconds};
  }
  throw new Error("Give the level as a percentage from 0 to 100 or give from, to and seconds.");
}

export const endLevel = (value: Level) => typeof value === "number" ? value : value.to;
export const duration = (n: number) => n + (n === 1 ? " second" : " seconds");
export function levelText(value: Level | undefined): string {
  if (value === undefined) return "no level";
  return typeof value === "number" ? value+"%" : value.from+"% to "+value.to+"% in "+duration(value.seconds);
}

/** Sample a transition at elapsed seconds. Only the short move into the state eases in and out. */
export function levelAt(value: Level, previous: number, elapsed: number) {
  const first = typeof value === "number" ? value : value.from;
  const lead = previous === first ? 0 : 0.6;
  if (elapsed < lead && lead > 0) {
    const t = Math.max(0,elapsed/lead);
    return {percent:previous+(first-previous)*t*t*(3-2*t),moving:true};
  }
  if (typeof value !== "number" && first !== value.to && elapsed-lead < value.seconds)
    return {percent:first+(value.to-first)*Math.max(0,elapsed-lead)/value.seconds,moving:true};
  return {percent:endLevel(value),moving:false};
}
