import { defineConfig } from "vitest/config";

export default defineConfig({
  root: import.meta.dirname,
  test: {
    setupFiles: [`${import.meta.dirname}/test/test-file-limit.mjs`],
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
