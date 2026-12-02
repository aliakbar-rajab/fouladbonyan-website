import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default defineConfig(
  // Vendored agent-skill bundles are third-party code installed into the repo;
  // they are not built or shipped, so they are not held to this repo's lint rules.
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      ".agents/skills/**",
      ".claude/skills/**",
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ["**/*.{ts,tsx,mjs}", "functions/**/*.js"],
    languageOptions: {
      ecmaVersion: 2024,
      globals: globals.browser,
    },
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": [
        "warn",
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: [
      "scripts/**/*.mjs",
      "perf-reports/**/*.mjs",
      "eslint.config.mjs",
      "vite.config.ts",
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ["tests/**/*.mjs"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ["workers/**/*.mjs", "functions/**/*.js"],
    languageOptions: {
      globals: globals.serviceworker,
    },
  },
);
