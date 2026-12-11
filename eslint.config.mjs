import globals from "globals";
import nextPlugin from "@next/eslint-plugin-next";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: [
      ".next/**",
      ".tmp/**",
      "build/**",
      "next-env.d.ts",
      "node_modules/**",
      "out/**",
      "patches/**",
      "stitch_assets/**",
    ],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      "@next/next": nextPlugin,
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      "@typescript-eslint/no-unused-expressions": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
    },
  },
  {
    // Country Snapshots module boundary: nothing outside the five module
    // paths may import from country-snapshots/*. Keeps the feature cleanly
    // extractable and removable.
    files: ["**/*.{ts,tsx,js,jsx,mjs}"],
    ignores: [
      "app/countrysnapshots/**",
      "app/api/countrysnapshots/**",
      "lib/country-snapshots/**",
      "components/country-snapshots/**",
      "scripts/import-country-snapshots.ts",
      "scripts/augment-country-snapshot-types.ts",
      "scripts/consolidate-country-snapshot-indicators.ts",
      "scripts/generate-dataflow-dimensions.ts",
      "tests/country-snapshots/**",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/country-snapshots/**", "**/country-snapshots"],
              message:
                "Country Snapshots is a self-contained module. Code outside the five module paths may not import from it.",
            },
          ],
        },
      ],
    },
  },
  {
    // A deployment switches Country Snapshots on by listing its plugin in the
    // profile, so profiles and surfer.config.ts may import the module's entry
    // point (country-snapshots/plugin), and nothing else of it. Mirrored by
    // tests/country-snapshots/module-boundary.test.ts.
    files: ["profiles/**/*.{ts,tsx}", "surfer.config.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "(^|/)country-snapshots(/(?!plugin$).*)?$",
              message:
                "A profile may import Country Snapshots' plugin entry (country-snapshots/plugin) only.",
            },
          ],
        },
      ],
    },
  },
  {
    // Organisation profiles: core code reads the deployment's profile through
    // lib/profile and never imports a profile itself, so another organisation
    // adopts the core by changing surfer.config.ts alone. Mirrored by
    // tests/profile-boundary.test.ts. The TypeScript variant of the rule, so
    // it does not replace the Country Snapshots restriction above (two
    // configs of one rule on a file: the later wins).
    files: ["**/*.{ts,tsx}"],
    ignores: ["surfer.config.ts", "profiles/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/profiles/**", "**/profiles", "@/profiles/**"],
              message:
                "Read the organisation profile through lib/profile; only surfer.config.ts chooses a profile.",
            },
          ],
        },
      ],
    },
  },
];