import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const webRoot = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig({
  resolve: {
    // Same alias as tsconfig.json "paths": "@/*" -> "./*"
    alias: [{ find: /^@\//, replacement: webRoot }],
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts", "tests/stub-openrouter/**/*.test.ts"],
  },
});
