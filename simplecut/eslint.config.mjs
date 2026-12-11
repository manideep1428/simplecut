import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import preferObjectParams from "./eslint/rules/prefer-object-params.mjs";

const simpleCutPlugin = {
  meta: { name: "eslint-plugin-simple-cut", version: "0.0.0" },
  rules: { "prefer-object-params": preferObjectParams },
};

// Editor code. web's own files (shadcn kit, theme provider,
// lib/utils, hooks/use-mobile) keep the default rules.
const editorFiles = ["src/**/*.{ts,tsx}"];
const webOwnedFiles = [
  "src/components/ui/**",
  "src/components/theme-provider.tsx",
  "src/hooks/use-mobile.ts",
  "src/lib/**",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: editorFiles,
    ignores: webOwnedFiles,
    plugins: { "simple-cut": simpleCutPlugin },
    rules: {
      // Convention: one destructured object param instead of positional params.
      "simple-cut/prefer-object-params": "error",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      // The editor syncs local state from props and imperative APIs (canvas,
      // media, IndexedDB) inside effects. These React Compiler rules flag that
      // pattern; rewriting each site changes editor behavior, so they warn here.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "convex/_generated/**",
    
  ]),
]);

export default eslintConfig;
