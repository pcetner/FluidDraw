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

/** Sample a level at elapsed seconds. A state shows its first level at once, so that only a timed change moves. */
export function levelAt(value: Level, elapsed: number) {
  if (typeof value !== "number" && value.from !== value.to && elapsed < value.seconds)
    return {percent:value.from+(value.to-value.from)*Math.max(0,elapsed)/value.seconds,moving:true};
  return {percent:endLevel(value),moving:false};
}
