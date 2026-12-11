import { defineConfig } from "vite";

export default defineConfig({
  root: "playground",
  server: { fs: { allow: [".."] } },
  build: { target: "esnext", outDir: "../dist-playground", emptyOutDir: true, chunkSizeWarningLimit: 10000 },
});
