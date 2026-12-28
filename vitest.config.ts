import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve("src") } },
  test: { environment: "node", setupFiles: ["tests/setup.ts"], testTimeout: 20_000 },
});
