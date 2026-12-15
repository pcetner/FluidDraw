export const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';
const entities: Record<string, string> = {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  "\r": "&#13;", "\n": "&#10;", "\t": "&#9;"};
export function escaped(value: string | number) {
  return typeof value === "number" ? String(value) :
    value.replace(/[&<>"']|[^\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, c => entities[c] ?? "\ufffd");
}

export function xml(tag: string, attrs: Record<string, string | number | undefined>, body = "") {
  let start = "<" + tag;
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) start += " " + key + '="' + escaped(value) + '"';
  return body ? start + ">" + body + "</" + tag + ">" : start + "/>";
}

