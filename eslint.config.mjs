import globals from "globals";
import nextPlugin from "@next/eslint-plugin-next";
import tseslint from "typescript-eslint";

const PROFILE_IMPORTS = {
  group: ["**/profiles/**", "**/profiles", "@/profiles/**"],
  message:
    "Read the organisation profile through @sdmx-surfer/core/profile; only surfer.config.ts and surfer.agent.ts choose a profile.",
};
const APP_IMPORTS = {
  group: ["@/*", "@/**", "**/surfer.config", "**/surfer.agent"],
  message: "A package may not import the app: take what it needs from the profile or as an argument.",
};
const PLUGIN_IMPORTS = {
  group: ["@sdmx-surfer/country-snapshots", "@sdmx-surfer/country-snapshots/**", "**/country-snapshots/**"],
  message: "Core and UI may not import a plugin; plugins depend on them, not the reverse.",
};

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
      // Workspace apps' build output and generated Next types.
      "apps/*/.next/**",
      "apps/*/next-env.d.ts",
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
    // Organisation profiles: core reads the deployment's profile through
    // @sdmx-surfer/core/profile and never imports a profile itself, so another
    // organisation adopts the core by changing surfer.config.ts and
    // surfer.agent.ts alone. Mirrored by tests/profile-boundary.test.ts.
    files: ["**/*.{ts,tsx}"],
    ignores: ["surfer.config.ts", "surfer.agent.ts", "profiles/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", { patterns: [PROFILE_IMPORTS] }],
    },
  },
  {
    // Package boundaries, as they will be once the packages are their own
    // repositories: a package imports no app file and no package above it.
    // Core imports neither UI nor a plugin; UI imports no plugin. Mirrored by
    // tests/package-boundaries.test.ts.
    files: ["packages/core/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [PROFILE_IMPORTS, APP_IMPORTS, { group: ["@sdmx-surfer/ui", "@sdmx-surfer/ui/**"], message: "Core may not import UI." }, PLUGIN_IMPORTS] },
      ],
    },
  },
  {
    files: ["packages/ui/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [PROFILE_IMPORTS, APP_IMPORTS, PLUGIN_IMPORTS] },
      ],
    },
  },
  {
    // A plugin imports core and UI by name, and nothing of the app but the
    // content modules the app supplies under their aliases.
    files: ["packages/country-snapshots/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [PROFILE_IMPORTS, APP_IMPORTS] },
      ],
    },
  },
];