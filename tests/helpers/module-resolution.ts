import { join } from "node:path";
import ts from "typescript";
import { ALIAS_APP_DIR } from "./workspace";

// Where an import lands, decided by TypeScript's own module resolution with
// the repository's tsconfig: its paths (the app aliases) and, through the
// workspace links in node_modules, each package's exports map. Comparing the
// files imports land on, rather than how they are spelled, means every
// spelling of a module counts as that module: "@sdmx-surfer/core/deployment",
// "@sdmx-surfer/core/internal/deployment/deployment" and "./deployment" alike. The app
// aliases come from the PDH app's tsconfig, or the reference app's when PDH
// is not checked out (helpers/workspace.ts).

const ROOT = process.cwd();

function compilerOptions(): ts.CompilerOptions {
  const configFile = join(ALIAS_APP_DIR, "tsconfig.json");
  const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  // Only the compiler options: parsing the whole project would enumerate
  // every included file. The paths are relative to the tsconfig, so anchor them there.
  const { options, errors } = ts.convertCompilerOptionsFromJson(config.compilerOptions, ALIAS_APP_DIR, configFile);
  if (errors.length > 0) throw new Error(ts.flattenDiagnosticMessageText(errors[0].messageText, "\n"));
  return { ...options, baseUrl: options.baseUrl ?? ALIAS_APP_DIR };
}

const OPTIONS = compilerOptions();
const CACHE = ts.createModuleResolutionCache(ROOT, (name) => name, OPTIONS);

/**
 * The source file `specifier` resolves to when imported from `from`, or null
 * for anything outside the repository's own sources: npm packages, Node
 * built-ins, declaration files, and specifiers that resolve to nothing.
 * `from` need not exist, so a fixture can be resolved as if it sat in place.
 */
export function resolveImport(from: string, specifier: string): string | null {
  const { resolvedModule } = ts.resolveModuleName(specifier, from, OPTIONS, ts.sys, CACHE);
  if (!resolvedModule || resolvedModule.extension === ts.Extension.Dts) return null;
  // Not isExternalLibraryImport: the workspace packages are found through
  // node_modules too, and flagged external, but their links resolve to the
  // sources under packages/, which is what counts.
  const file = resolvedModule.resolvedFileName;
  return file.split(/[\\/]/).includes("node_modules") ? null : file;
}
