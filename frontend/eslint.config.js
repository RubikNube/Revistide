import js from "@eslint/js";
import ts from "typescript-eslint";
import hooks from "eslint-plugin-react-hooks";
import globals from "globals";
export default ts.config(
  { ignores: ["dist", "src/components/map-zoom.js"] },
  js.configs.recommended,
  {
    files: ["scripts/**/*.mjs", "pwa-tests/**/*.mjs"],
    languageOptions: { globals: globals.node },
  },
  {
    files: ["scripts/service-worker.js"],
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        __PRECACHE_FILES__: "readonly",
        __BUILD_VERSION__: "readonly",
      },
    },
  },
  ...ts.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { "react-hooks": hooks },
    rules: {
      ...hooks.configs.recommended.rules,
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
    },
  },
);
