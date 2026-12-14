import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "test-results/**", "playwright-report/**", "public-demo/**"] },
  js.configs.recommended,
  {
    files: ["api/**/*.js", "shared/**/*.cjs", "scripts/**/*.mjs", "*.config.mjs", "tests/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["script.js", "frontend/**/*.mjs", "tests/e2e/**/*.mjs"],
    languageOptions: { sourceType: "module", globals: globals.browser },
  },
  { files: ["tests/e2e/**/*.mjs"], languageOptions: { globals: { process: "readonly" } } },
  { rules: { "no-empty": ["error", { allowEmptyCatch: true }] } },
];
