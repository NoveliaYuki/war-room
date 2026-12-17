/** @fileoverview ESLint configuration for first-party JavaScript. */

import js from "@eslint/js";
import globals from "globals";
import jsdoc from "eslint-plugin-jsdoc";

/**
 * ESLint rules for every first-party JavaScript file.
 *
 * Findings that predate a rule are listed per rule and file in `lint-exceptions.json`; `npm run lint:js` fails on any
 * finding outside that list and on any listed finding that no longer exists. Function complexity and length are
 * checked by `scripts/check-quality.mjs`.
 */
const rules = {
  "no-unused-vars": ["error", { args: "after-used", argsIgnorePattern: "^_", caughtErrors: "none" }],
  "no-undef": "error",
  eqeqeq: ["error", "always", { null: "ignore" }],
  "no-eval": "error",
  "no-implied-eval": "error",
  "no-new-func": "error",
  "no-var": "error",
  "prefer-const": "error",
  "jsdoc/check-tag-names": "error",
  "jsdoc/check-types": "error",
  "jsdoc/check-param-names": "error",
  "jsdoc/valid-types": "error",
  "jsdoc/require-jsdoc": [
    "error",
    { publicOnly: true, require: { FunctionDeclaration: true, ClassDeclaration: true, MethodDefinition: true } },
  ],
  "jsdoc/require-description": "error",
  "jsdoc/require-param": "error",
  "jsdoc/require-param-name": "error",
  "jsdoc/require-param-type": "error",
  "jsdoc/require-param-description": "error",
  "jsdoc/require-returns": "error",
  "jsdoc/require-returns-type": "error",
  "jsdoc/require-returns-description": "error",
  "jsdoc/require-file-overview": "error",
};

/** Flat configuration used by `npm run lint:js`. */
export default [
  { ignores: ["**/node_modules/**", "**/coverage/**", "**/dist-demo/**"] },
  { ...js.configs.recommended, rules: {} },
  {
    files: ["**/*.js", "**/*.mjs"],
    plugins: { jsdoc },
    languageOptions: { ecmaVersion: "latest", sourceType: "module", globals: { ...globals.browser, ...globals.node } },
    settings: { jsdoc: { mode: "typescript", tagNamePreference: { file: "fileoverview" } } },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    rules,
  },
];
