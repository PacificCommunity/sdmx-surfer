import globals from "globals";
import nextPlugin from "@next/eslint-plugin-next";
import tseslint from "typescript-eslint";
import { existsSync } from "node:fs";
import { tsImport } from "tsx/esm/api";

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

// Re-exports. A package's public entries (packages/*/src/entries/, one file
// per supported subpath) are lists of named re-exports, so what a release
// promises is visible name by name; nowhere else may a module re-export, so
// no shim or barrel can widen or blur that surface. `export *` is banned
// everywhere, entries included: it promises whatever the target exports.
// The apps' generated route files and proxy.ts re-export the packages'
// modules too; they are exempt exactly, by the list `surfer routes sync`
// writes for each app (planRouteFiles), not by folder.
const EXPORT_ALL = {
  selector: "ExportAllDeclaration",
  message: "`export *` promises whatever the target exports: name each export.",
};
const RE_EXPORT = {
  selector: "ExportNamedDeclaration[source]",
  message:
    "Re-exports belong to a package's public entries (packages/*/src/entries/) alone: import from the module that defines the name.",
};
const ENTRY_FILES = ["packages/*/src/entries/**/*.ts"];

// Environment reads. Surfer's code reads its variables through
// packages/core/src/deployment/env.ts, whose reader and `Environment` type accept only
// the names the registry (environment-variables.ts) lists; raw `process.env`
// anywhere else would read a name the registry, the published document and
// `surfer check --env` know nothing about. The selectors cover member access
// (`process.env`, `process["env"]`, `globalThis.process.env`, so also
// `Object.keys(process.env)` and `"X" in process.env`), aliasing `process` or
// destructuring `env` out of it, `in` checks on `process`, handing `process`
// to a function, and the process module itself (`node:process` or `process`,
// imported, re-exported, required or fetched with getBuiltinModule: it is
// the same object, and its `env` is the same environment). The one exception
// is the literal `process.env.NEXT_PUBLIC_<NAME>` or `process.env.NODE_ENV`:
// Next inlines exactly that expression into browser bundles at build time,
// where a reader call would find nothing; tests/environment-variables.test.ts
// checks each such name is registered. Tests read and stub the environment
// freely.
const RAW_ENVIRONMENT_MESSAGE =
  "Read Surfer's variables with readEnv() or take an `Environment` argument (packages/core/src/deployment/env.ts); register a new name in environment-variables.ts.";
const RAW_ENVIRONMENT = [
  {
    selector:
      "MemberExpression:matches([object.name='process'], [object.property.name='process']):matches([property.name='env'], [property.value='env'])" +
      ":not(MemberExpression[computed=false][property.name=/^(NEXT_PUBLIC_[A-Z0-9_]+|NODE_ENV)$/] > MemberExpression.object)",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
  {
    selector:
      "VariableDeclarator:matches([init.name='process'], [init.property.name='process']):matches([id.type='Identifier'], " +
      ":has(ObjectPattern > Property[key.name='env']), :has(ObjectPattern > RestElement))",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
  {
    selector: "AssignmentExpression:matches([right.name='process'], [right.property.name='process'])",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
  {
    selector: "BinaryExpression[operator='in']:matches([right.name='process'], [right.property.name='process'])",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
  {
    selector: "CallExpression > :matches(Identifier[name='process'], MemberExpression[property.name='process']).arguments",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
  {
    selector:
      ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/^(node:)?process$/]",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
  {
    selector: "CallExpression > Literal.arguments[value=/^(node:)?process$/]",
    message: RAW_ENVIRONMENT_MESSAGE,
  },
];
// The reader itself; Country Snapshots' reader of its own two settings,
// which are the extension's and not on Surfer's registry
// (packages/country-snapshots/src/settings.ts); and the tests, which stub and
// inspect the environment.
const ENVIRONMENT_READERS = ["packages/core/src/deployment/env.ts", "packages/country-snapshots/src/settings.ts", "tests/**"];

// Gateway access. Surfer's own code reaches the SDMx MCP gateway only through
// the typed operations (gateway-operations.ts): `withGateway`
// (mcp-connection.ts, public as @sdmx-surfer/core/gateway) and `sharedGateway`
// (mcp-client.ts). The MCP SDK, the raw tool calls and the tool list stay in
// the modules that build them; the agent's tool exposure hands the tools to
// the model and calls none itself. RAW_GATEWAY_ACCESS says who may import each
// name of those modules. A module matches however its path is spelled
// (relative, through @sdmx-surfer/core/internal, with an extension); a
// namespace import, a default import or `export *` takes names nobody may, so
// it is reported too; a dynamic import of them is banned outright. Tests are
// exempt. tests/gateway-contract.test.ts shows the rules firing.
const GATEWAY_MESSAGE =
  "Reach the gateway through its operations: withGateway (@sdmx-surfer/core/gateway) or sharedGateway (mcp-client.ts); see RAW_GATEWAY_ACCESS in eslint.config.mjs.";
const CORE = "packages/core/src/";
// The chat handlers and the turn pipeline they share hand the gateway's tools to the model.
const AGENT_TOOL_FILES = [CORE + "routes/api/chat.ts", CORE + "chat/assistant.ts", CORE + "chat/chat-turn.ts"];
const RAW_GATEWAY_ACCESS = {
  "mcp-connection": {
    withGateway: "anyone",
    executeTool: [CORE + "mcp/mcp-client.ts", CORE + "ops/gateway-check.ts"],
    McpTools: [CORE + "mcp/mcp-client.ts"],
    // Where the gateway is, for connecting and for reporting it; no tool call.
    mcpTransportConfig: [CORE + "mcp/mcp-client.ts", CORE + "ops/gateway-check.ts", "scripts/build-index.ts"],
    gatewayHeaders: [CORE + "ops/environment-check.ts"],
  },
  "mcp-client": {
    sharedGateway: "anyone",
    sharedMcpTools: [CORE + "chat/chat-turn.ts"],
  },
};
const MCP_SDK_FILES = [CORE + "mcp/mcp-connection.ts", CORE + "mcp/mcp-client.ts", CORE + "ops/gateway-check.ts"];
// Every file with an exception, each linted with its own allowance.
const GATEWAY_FILES = [
  ...new Set([
    ...MCP_SDK_FILES,
    ...Object.values(RAW_GATEWAY_ACCESS).flatMap((names) => Object.values(names).flatMap((who) => (who === "anyone" ? [] : who))),
  ]),
];
// `\W` rather than `/`: a selector's regular expression cannot hold a slash.
const GATEWAY_DYNAMIC_IMPORT = {
  selector: "ImportExpression[source.value=/(^|\\W)mcp-(connection|client)(\\.[cm]?[jt]sx?)?$|^@ai-sdk\\Wmcp(\\W|$)/]",
  message: GATEWAY_MESSAGE,
};
const AGENT_TOOL_CALL = {
  selector: "CallExpression:matches([callee.property.name='execute'], [callee.property.value='execute'])",
  message: "The agent's tool exposure hands the gateway's tools to the model and calls none: " + GATEWAY_MESSAGE,
};
function gatewayImports(file) {
  const patterns = Object.entries(RAW_GATEWAY_ACCESS).map(([module, names]) => ({
    regex: "(^|/)" + module + "(\\.[cm]?[jt]sx?)?$",
    allowImportNames: Object.entries(names)
      .filter(([, who]) => who === "anyone" || who.includes(file))
      .map(([name]) => name),
    message: GATEWAY_MESSAGE,
  }));
  if (!MCP_SDK_FILES.includes(file)) patterns.push({ regex: "^@ai-sdk/mcp(/|$)", message: GATEWAY_MESSAGE });
  return ["error", { patterns }];
}

// Node cannot load the packages' TypeScript sources (their imports are
// extensionless); tsx can, as for vitest.config.ts and the `surfer` CLI.
const { planRouteFiles } = await tsImport("./packages/core/src/cli/routes.ts", import.meta.url);
// An app's generated files, or none where the app is absent: the package
// checks run with the PDH app deleted, the reference app alone remaining.
async function generatedFiles(appDir) {
  if (!existsSync(new URL("./" + appDir + "surfer.routes.ts", import.meta.url))) return [];
  const { ROUTES } = await tsImport("./" + appDir + "surfer.routes.ts", import.meta.url);
  const { stack } = await tsImport("./" + appDir + "surfer.stack.ts", import.meta.url);
  // Config `files` are globs: dynamic segments ("[id]") must match literally.
  return planRouteFiles(ROUTES, stack)
    .map((file) => appDir + file.path.split("\\").join("/"))
    .filter((path) => /\.tsx?$/.test(path))
    .map((path) => path.replace(/[[\]()*?!+@{}]/g, "\\$&"));
}
const GENERATED_FILES = [...(await generatedFiles("")), ...(await generatedFiles("apps/reference/"))];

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
      // The example consumer is built only from the packed packages
      // (scripts/packed-install.sh consumer), never against the workspace.
      "examples/**",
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
    // Core imports neither UI nor a plugin; UI imports no plugin. Relative
    // paths that leave a package are checked by tests/package-boundaries.test.ts.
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
  {
    files: ["**/*.{ts,tsx,mts,mjs}"],
    ignores: [...ENTRY_FILES, ...GENERATED_FILES, ...ENVIRONMENT_READERS],
    rules: {
      "no-restricted-syntax": ["error", EXPORT_ALL, RE_EXPORT, ...RAW_ENVIRONMENT, GATEWAY_DYNAMIC_IMPORT],
    },
  },
  {
    files: ENVIRONMENT_READERS,
    rules: {
      "no-restricted-syntax": ["error", EXPORT_ALL, RE_EXPORT],
    },
  },
  {
    files: [...ENTRY_FILES, ...GENERATED_FILES],
    rules: {
      "no-restricted-syntax": ["error", EXPORT_ALL, ...RAW_ENVIRONMENT, GATEWAY_DYNAMIC_IMPORT],
    },
  },
  {
    files: AGENT_TOOL_FILES,
    rules: {
      "no-restricted-syntax": ["error", EXPORT_ALL, RE_EXPORT, ...RAW_ENVIRONMENT, GATEWAY_DYNAMIC_IMPORT, AGENT_TOOL_CALL],
    },
  },
  {
    files: ["**/*.{ts,tsx,mts,mjs}"],
    ignores: ["tests/**", ...GATEWAY_FILES],
    rules: {
      "no-restricted-imports": gatewayImports(null),
    },
  },
  ...GATEWAY_FILES.map((file) => ({ files: [file], rules: { "no-restricted-imports": gatewayImports(file) } })),
];