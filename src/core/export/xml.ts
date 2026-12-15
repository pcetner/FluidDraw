export const declaration = '<?xml version="1.0" encoding="UTF-8"?>\n';
export function escaped(value: string | number) {
  return String(value).replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, "\ufffd")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&apos;").replaceAll("\r", "&#13;").replaceAll("\n", "&#10;").replaceAll("\t", "&#9;");
}

export function xml(tag: string, attrs: Record<string, string | number | undefined>, body = "") {
  let start = "<" + tag;
  for (const [key, value] of Object.entries(attrs)) if (value !== undefined) start += " " + key + '="' + escaped(value) + '"';
  return body ? start + ">" + body + "</" + tag + ">" : start + "/>";
}

