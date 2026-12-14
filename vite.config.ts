import {defineConfig} from "vitest/config";

// Two pages: the editor and the symbol sheet.
export default defineConfig({
  test: {css: {include: [/(tokens|symbol)\.css/]}},
  server: {port: 5180, strictPort: true},
  build: {rollupOptions: {input: {index: "index.html", symbols: "symbols.html"}}},
});
