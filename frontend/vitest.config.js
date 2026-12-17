/** @fileoverview Vitest configuration for the frontend unit tests and their coverage thresholds. */

import { defineConfig } from "vitest/config";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Creates the Vitest configuration for frontend unit tests. */
export default defineConfig({
  root: __dirname,
  resolve: {
    alias: {
      "@": resolve(__dirname, "./public/js"),
    },
  },
  test: {
    environment: "happy-dom",
    include: ["tests/unit/**/*.test.js"],
    coverage: {
      provider: "v8",
      include: ["public/js/**/*.js", "demo/**/*.js", "scripts/**/*.{js,mjs}"],
      reporter: ["text", "html", "clover", "json", "lcov", "json-summary"],
      thresholds: {
        statements: 95,
        branches: 90,
        functions: 95,
        lines: 95,
      },
    },
  },
});
