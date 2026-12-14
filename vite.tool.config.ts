import { defineConfig } from "vite";

export default defineConfig({
  build: {
    ssr: "tool/cli.ts",
    target: "node22",
    outDir: "build",
    emptyOutDir: false,
    rollupOptions: {output: {format: "es", entryFileNames: "fluiddraw.js", banner: "#!/usr/bin/env node"}},
  },
});
