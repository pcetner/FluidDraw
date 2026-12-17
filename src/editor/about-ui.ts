// The window with the license and the place where drawings are stored.

import { element } from "./dom";
import { openWindow } from "./overlay-ui";

const repository = "https://github.com/pcetner/FluidDraw";

function link(text: string, href: string): HTMLAnchorElement {
  const a = element("a", "link", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}

export function openAbout(): void {
  const line = (...content: (string | Node)[]): HTMLElement => {
    const p = element("p");
    p.append(...content);
    return p;
  };
  openWindow({ title: "About FluidDraw", width: 460, body: [
    element("p", "lab", "Your drawings"),
    line("Your drawings stay in this browser on this device. FluidDraw does not upload them. If you clear the browser data, they are deleted, so export a copy of each drawing that you want to keep."),
    element("p", "lab", "License"),
    line("FluidDraw is free for noncommercial use. Commercial use needs a separate license."),
    line(link("License terms", repository + "/blob/main/LICENSE.md"), " · ",
      link("Commercial license", repository + "/blob/main/COMMERCIAL-LICENSE.md"), " · ", link("Source code", repository)),
    line("© 2026 Peter Cetner"),
  ] });
}
