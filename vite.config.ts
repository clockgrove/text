// The live view: src/view/index.html built into dist/view/index.html as one self-contained file, served
// both as the MCP App's resource and as the web page at `/`.
import path from "node:path";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

export default defineConfig({
  root: path.join(import.meta.dirname, "src/view"),
  plugins: [viteSingleFile()],
  build: {
    outDir: path.join(import.meta.dirname, "dist/view"),
    emptyOutDir: true,
  },
});
