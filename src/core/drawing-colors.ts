export const hues = ["gray","blue","teal","green","amber","red","purple"] as const;
export const hexColor = /^#([a-fA-F\d]{3}){1,2}$/;
const paints = hexColor.source.slice(1,-1)+"|(tint|line)-("+hues.join("|")+")";
export const drawingColor = new RegExp("^("+paints+")$");
export const fluidPaint = new RegExp("^(ink|"+paints+")$");
export const cssToken = (key: string) => "var(--" + key + ")";
export function resolveColor(value: string, token = cssToken): string {
  return value.startsWith("tint-") || value.startsWith("line-") ? token(value) : value;
}
