import {copyFileSync, writeFileSync} from "node:fs";
import {defineConfig} from "vite";

// The public site: the editor is at editor/, and the root address opens it.
// Relative addresses let the site work under any repository name.
const out = "site";

// The browser blocks every request that a page script makes to a server, so drawings cannot leave the device.
const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; " +
  "img-src 'self' data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

const root = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="refresh" content="0; url=editor/">
  <title>FluidDraw</title>
</head>
<body><p><a href="editor/">Open FluidDraw</a></p></body>
</html>
`;

export default defineConfig({
  base: "./",
  build: {
    outDir: out + "/editor",
    emptyOutDir: true,
    rollupOptions: {input: {index: "index.html", symbols: "symbols.html"}},
  },
  plugins: [{
    name: "fluiddraw-site",
    transformIndexHtml: () => [{tag: "meta", attrs: {"http-equiv": "Content-Security-Policy", content: policy}, injectTo: "head-prepend"}],
    closeBundle() {
      writeFileSync(out + "/index.html", root);
      writeFileSync(out + "/.nojekyll", "");
      copyFileSync("LICENSE.md", out + "/LICENSE.txt");
      copyFileSync("COMMERCIAL-LICENSE.md", out + "/COMMERCIAL-LICENSE.txt");
      copyFileSync("NOTICE", out + "/NOTICE.txt");
      copyFileSync("src/fonts/OFL.txt", out + "/OFL.txt");
    },
  }],
});
