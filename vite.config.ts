import {defineConfig} from "vite";

// Two pages: the editor and the symbol sheet.
export default defineConfig({
  server: {port: 5180, strictPort: true},
  build: {rollupOptions: {input: {index: "index.html", symbols: "symbols.html"}}},
});
