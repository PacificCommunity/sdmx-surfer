// The packages' published surface, as the TypeScript checker sees it: per
// package, each exports key by category, and for every named entry the
// names it exports with what each promises. `npm run api-baseline` writes
// this to packages/<pkg>/api-baseline.json, the reviewed record of what each
// release promises; tests/package-interface.test.ts fails while the code and
// the record differ, so a change to the public API is a decision made in the
// diff of that file, never a side effect of editing both in-tree consumers.
//
// What a record holds, and where it stops (recording every type recursively
// would print half of zod and the AI SDK):
// - whether the entry exports a runtime value or only a type: `export type
//   { f }` leaves a consumer nothing to call, so it is recorded as type-only;
// - interfaces and enums as declared, classes by their public members, and
//   type aliases expanded one level, so an alias over an inferred type
//   (`z.infer<...>`, `ReturnType<...>`) records the shape a consumer writes;
// - values by their type as the checker infers it.
// A local type these name is recorded under its own name, which holds only
// because every such type is exported from a supported entry: `unexported`
// lists those that are not, and the interface test requires it empty.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const ROOT = process.cwd();

export type PackageName = "core" | "ui" | "country-snapshots";

/**
 * The packages in this checkout. Country Snapshots is a plugin that ships
 * with the PDH deployment, not with core and UI: the package repository
 * records it when it is present and never needs it.
 */
export const PACKAGES: readonly PackageName[] = (["core", "ui", "country-snapshots"] as const).filter((name) =>
  existsSync(join(ROOT, "packages", name, "package.json")),
);

/**
 * - supported: what apps and extensions build on; a change is a semver decision.
 * - framework: Next.js wiring an app holds (next.config.ts, the generated
 *   proxy.ts and instrumentation-client.ts, surfer.routes.ts, vitest.config.ts).
 *   They carry no promise beyond their names, so their signatures (which
 *   follow Next and Auth.js releases) are not recorded.
 * - routes: wildcard paths only the apps' generated route files import.
 * - css: stylesheets the generated app/surfer.css imports.
 * - internal: unsupported; shared between core and UI (which pins core
 *   exactly) and the deployment's own scripts and tests.
 */
export type EntryCategory = "supported" | "framework" | "routes" | "css" | "internal";

/** Named entries that are framework wiring; every other named entry is supported. */
export const FRAMEWORK_ENTRIES: Readonly<Record<string, true>> = {
  "@sdmx-surfer/core/next/with-surfer": true,
  "@sdmx-surfer/core/proxy": true,
  "@sdmx-surfer/core/bot-protection": true,
  "@sdmx-surfer/core/bot-protection/vercel-botid": true,
  "@sdmx-surfer/core/routes/manifest": true,
  "@sdmx-surfer/core/routes/app-routes": true,
  "@sdmx-surfer/ui/pages/manifest": true,
};

export interface ApiBaseline {
  /** Each exports key, by category. */
  paths: Record<string, EntryCategory>;
  /** Named entries: exported name → what it promises ("value" or "type" alone for framework entries). */
  entries: Record<string, Record<string, string>>;
}

export interface ApiSurface {
  /** The packages present, by name. */
  packages: ReadonlyMap<PackageName, ApiBaseline>;
  /** Local types a supported entry's names refer to that no supported entry exports, one line each. */
  unexported: readonly string[];
}

export function packageExports(name: PackageName): Record<string, string> {
  return JSON.parse(readFileSync(join(ROOT, "packages", name, "package.json"), "utf8")).exports;
}

export function categoryOf(name: PackageName, key: string): EntryCategory {
  if (key.endsWith(".css")) return "css";
  if (key.startsWith("./internal/")) return "internal";
  if (key.includes("*")) return "routes";
  return FRAMEWORK_ENTRIES["@sdmx-surfer/" + name + key.slice(1)] ? "framework" : "supported";
}

/** The named (supported and framework) entries of a package: key → file. */
export function namedEntries(name: PackageName): Record<string, string> {
  return Object.fromEntries(
    Object.entries(packageExports(name)).filter(([key]) => {
      const category = categoryOf(name, key);
      return category === "supported" || category === "framework";
    }),
  );
}

function compilerOptions(): ts.CompilerOptions {
  const configFile = join(ROOT, "tsconfig.json");
  const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, ROOT, configFile);
  return { ...options, noEmit: true, incremental: false, plugins: [] };
}

const PRINTER = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
const TYPE_FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.WriteArrowStyleSignature;

function print(node: ts.Node): string {
  return PRINTER.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()).replace(/\s+/g, " ").trim();
}

/** Whether an export makes a runtime value available: not when any re-export along the way is `export type`. */
function exportsValue(checker: ts.TypeChecker, exported: ts.Symbol): boolean {
  let symbol = exported;
  while (symbol.flags & ts.SymbolFlags.Alias) {
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isExportSpecifier(declaration) && (declaration.isTypeOnly || declaration.parent.parent.isTypeOnly)) return false;
    }
    symbol = checker.getImmediateAliasedSymbol(symbol) ?? checker.getAliasedSymbol(symbol);
  }
  return (symbol.flags & ts.SymbolFlags.Value) !== 0;
}

/** Declared in the packages' own source, as opposed to a dependency or the standard library. */
function isLocal(symbol: ts.Symbol): boolean {
  return (symbol.declarations ?? []).some((declaration) => {
    const file = declaration.getSourceFile().fileName;
    return file.startsWith(join(ROOT, "packages") + "/") && !file.includes("/node_modules/");
  });
}

function isHidden(member: ts.Declaration): boolean {
  const name = ts.getNameOfDeclaration(member);
  return (name !== undefined && ts.isPrivateIdentifier(name)) ||
    (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Private) !== 0;
}

const MEMBER_MODIFIERS: ReadonlyArray<[ts.ModifierFlags, string]> = [
  [ts.ModifierFlags.Static, "static "],
  [ts.ModifierFlags.Protected, "protected "],
  [ts.ModifierFlags.Abstract, "abstract "],
  [ts.ModifierFlags.Readonly, "readonly "],
];

function modifiers(member: ts.Declaration): string {
  const flags = ts.getCombinedModifierFlags(member);
  return MEMBER_MODIFIERS.filter(([flag]) => flags & flag).map(([, text]) => text).join("");
}

/** A class by what a consumer can reach: its heritage, constructor and non-private members, each typed by the checker. */
function classSignature(checker: ts.TypeChecker, declaration: ts.ClassDeclaration): string {
  const members: string[] = [];
  const signatureOf = (node: ts.SignatureDeclaration) => {
    const signature = checker.getSignatureFromDeclaration(node);
    return signature ? checker.signatureToString(signature, node, ts.TypeFormatFlags.NoTruncation) : "unknown";
  };
  const typeOf = (node: ts.Node) => checker.typeToString(checker.getTypeAtLocation(node), node, TYPE_FLAGS);
  for (const member of declaration.members) {
    if (isHidden(member) || ts.isClassStaticBlockDeclaration(member) || ts.isSemicolonClassElement(member)) continue;
    // An implementation behind overloads is not callable as written.
    if ("body" in member && member.body && ts.isFunctionLike(member) && declaration.members.some(
      (other) => other !== member && other.kind === member.kind && other.name?.getText() === member.name?.getText(),
    )) continue;
    const name = member.name?.getText() ?? "";
    if (ts.isConstructorDeclaration(member)) {
      const parameters = member.parameters.map((parameter) =>
        (parameter.dotDotDotToken ? "..." : "") + parameter.name.getText() +
        (parameter.questionToken || parameter.initializer ? "?" : "") + ": " + typeOf(parameter));
      members.push(modifiers(member) + "constructor(" + parameters.join(", ") + ")");
      for (const parameter of member.parameters) {
        if (ts.getCombinedModifierFlags(parameter) & ts.ModifierFlags.ParameterPropertyModifier && !isHidden(parameter)) {
          members.push(modifiers(parameter) + parameter.name.getText() + ": " + typeOf(parameter));
        }
      }
    } else if (ts.isPropertyDeclaration(member)) {
      members.push(modifiers(member) + name + (member.questionToken ? "?" : "") + ": " + typeOf(member));
    } else if (ts.isMethodDeclaration(member)) {
      members.push(modifiers(member) + name + (member.questionToken ? "?" : "") + signatureOf(member));
    } else if (ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
      members.push(modifiers(member) + (ts.isGetAccessorDeclaration(member) ? "get " : "set ") + name + signatureOf(member));
    } else {
      members.push(print(member));
    }
  }
  const heritage = (declaration.heritageClauses ?? []).map((clause) => " " + print(clause)).join("");
  const parameters = declaration.typeParameters ? "<" + declaration.typeParameters.map(print).join(", ") + ">" : "";
  return "export class " + declaration.name?.getText() + parameters + heritage + " { " + members.map((member) => member + ";").join(" ") + " }";
}

/** Whether a written type depends on `typeof` a value, directly or through the local aliases it names. */
function inferred(checker: ts.TypeChecker, node: ts.Node, seen = new Set<ts.Node>()): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (ts.isTypeQueryNode(node)) return true;
  if (ts.isTypeReferenceNode(node)) {
    const referenced = checker.getSymbolAtLocation(node.typeName);
    const target = referenced && referenced.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(referenced) : referenced;
    if (target && isLocal(target)) {
      for (const declaration of target.declarations ?? []) {
        if (ts.isTypeAliasDeclaration(declaration) && inferred(checker, declaration.type, seen)) return true;
      }
    }
  }
  return ts.forEachChild(node, (child) => inferred(checker, child, seen) || undefined) ?? false;
}

/** What a supported entry promises for one name. */
function signature(checker: ts.TypeChecker, symbol: ts.Symbol, value: boolean): string {
  const declaration = symbol.declarations?.[0];
  if (!declaration) return "unknown";
  const source = declaration.getSourceFile();
  const parts: string[] = [];
  for (const node of symbol.declarations ?? []) {
    if (ts.isInterfaceDeclaration(node) || ts.isEnumDeclaration(node)) parts.push(print(node));
    else if (ts.isTypeAliasDeclaration(node)) {
      // As written, unless written in terms of a value's inferred type,
      // whose shape the text does not show; the checker's union order is
      // not stable across programs, so it prints only what text cannot.
      // An expansion that comes out as a bare name is a dependency's type,
      // which the text names better.
      const shape = inferred(checker, node.type)
        ? checker.typeToString(checker.getDeclaredTypeOfSymbol(symbol), node, TYPE_FLAGS | ts.TypeFormatFlags.InTypeAlias)
        : null;
      if (shape === null || /^[\w$]+$/.test(shape)) parts.push(print(node));
      else {
        const parameters = node.typeParameters ? "<" + node.typeParameters.map(print).join(", ") + ">" : "";
        parts.push("export type " + symbol.name + parameters + " = " + shape + ";");
      }
    } else if (ts.isClassDeclaration(node)) parts.push(classSignature(checker, node));
  }
  if (symbol.flags & ts.SymbolFlags.Value && !(symbol.flags & ts.SymbolFlags.Class)) {
    const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
    parts.push((symbol.flags & ts.SymbolFlags.Function ? "function " : "const ") + checker.typeToString(type, source, TYPE_FLAGS));
  }
  // `export type { f }` exports a value's type and nothing to call.
  const recorded = (parts.join(" & ") || "unknown");
  return symbol.flags & ts.SymbolFlags.Value && !value ? "type-only " + recorded : recorded;
}

/** The checker names types from other modules by absolute path; the record must read the same on every machine. */
function portable(text: string): string {
  return text
    .replace(/import\("[^"]*\/node_modules\/((?:@[^/"]+\/)?[^/"]+)[^"]*"\)/g, 'import("$1")')
    .split(ROOT + "/").join("");
}

/**
 * The local named types a name's record refers to: walks its type through
 * anonymous objects, unions, signatures and type arguments, and stops at
 * each named type (a local one is collected, a dependency's is not
 * entered). The checker also prints names as the source wrote them, past
 * types it has already resolved (an alias of `Readonly<...>`, a parameter
 * annotated with an alias of an inferred type), so each type its
 * declarations write by name is collected too when the record shows it.
 */
function referencedTypes(checker: ts.TypeChecker, symbol: ts.Symbol, record: string): Set<ts.Symbol> {
  const found = new Set<ts.Symbol>();
  const seen = new Set<ts.Type>();
  const visitSignature = (signature: ts.Signature) => {
    for (const parameter of signature.typeParameters ?? []) {
      const constraint = parameter.getConstraint();
      if (constraint) visit(constraint);
    }
    for (const parameter of signature.parameters) visit(checker.getTypeOfSymbol(parameter));
    visit(signature.getReturnType());
  };
  const visitMembers = (type: ts.Type) => {
    for (const property of checker.getPropertiesOfType(type)) {
      if (property.valueDeclaration && isHidden(property.valueDeclaration)) continue;
      visit(checker.getTypeOfSymbol(property));
    }
    for (const signature of [...type.getCallSignatures(), ...type.getConstructSignatures()]) visitSignature(signature);
    for (const index of checker.getIndexInfosOfType(type)) {
      visit(index.keyType);
      visit(index.type);
    }
  };
  const visit = (type: ts.Type, root = false): void => {
    if (seen.has(type)) return;
    seen.add(type);
    for (const argument of type.aliasTypeArguments ?? []) visit(argument);
    const alias = type.aliasSymbol;
    const named = alias ?? (type.flags & ts.TypeFlags.Object ? type.getSymbol() : undefined);
    const isNamedType = named !== undefined && (named.flags & (ts.SymbolFlags.Type | ts.SymbolFlags.Class)) !== 0 &&
      !(named.flags & ts.SymbolFlags.TypeLiteral) && named.name !== "__type" && named.name !== "__object";
    if (!root && isNamedType && named !== undefined) {
      if (isLocal(named)) found.add(named);
      if (type.flags & ts.TypeFlags.Object && (type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) {
        for (const argument of checker.getTypeArguments(type as ts.TypeReference)) visit(argument);
      }
      return;
    }
    if (type.isUnionOrIntersection()) {
      for (const member of type.types) visit(member);
      return;
    }
    if (type.flags & ts.TypeFlags.Object) {
      if ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) {
        for (const argument of checker.getTypeArguments(type as ts.TypeReference)) visit(argument);
      }
      if (root || !named || isLocal(named) || !isNamedType) {
        for (const base of type.isClassOrInterface() ? checker.getBaseTypes(type) : []) visit(base);
        visitMembers(type);
      }
    }
  };
  if (symbol.flags & ts.SymbolFlags.Class) {
    visit(checker.getDeclaredTypeOfSymbol(symbol), true);
    for (const signature of checker.getTypeOfSymbol(symbol).getConstructSignatures()) visitSignature(signature);
  } else if (symbol.flags & (ts.SymbolFlags.Interface | ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Enum)) {
    visit(checker.getDeclaredTypeOfSymbol(symbol), true);
  }
  // A value's type is named by its annotation (`const f: Preprocessor`), so it is not a root.
  if (symbol.flags & ts.SymbolFlags.Value && !(symbol.flags & ts.SymbolFlags.Class)) visit(checker.getTypeOfSymbol(symbol));
  const written = (node: ts.Node): void => {
    const name = ts.isTypeReferenceNode(node) ? node.typeName
      : ts.isExpressionWithTypeArguments(node) ? node.expression
      : ts.isTypeQueryNode(node) ? node.exprName
      : undefined;
    const referenced = name && checker.getSymbolAtLocation(name);
    if (referenced) {
      const target = referenced.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(referenced) : referenced;
      if (!(target.flags & ts.SymbolFlags.TypeParameter) && isLocal(target) && new RegExp("\\b" + target.name + "\\b").test(record)) {
        found.add(target);
      }
    }
    ts.forEachChild(node, written);
  };
  for (const declaration of symbol.declarations ?? []) {
    if (ts.isInterfaceDeclaration(declaration) || ts.isEnumDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration)) {
      written(declaration);
    } else if (ts.isFunctionDeclaration(declaration)) {
      // The signature as written, not the body.
      for (const part of [...(declaration.typeParameters ?? []), ...declaration.parameters]) written(part);
      if (declaration.type) written(declaration.type);
    } else if (ts.isVariableDeclaration(declaration) && declaration.type) written(declaration.type);
  }
  found.delete(symbol);
  return found;
}

/**
 * The current surface of every package present, computed with one program
 * over all named entries. `readFile` answers for a file in place of the
 * disk (undefined: read it), so a test can check that an edit shows.
 */
export function computeApiSurface(readFile?: (fileName: string) => string | undefined): ApiSurface {
  const options = compilerOptions();
  const host = ts.createCompilerHost(options);
  if (readFile) {
    const fromDisk = host.readFile;
    host.readFile = (fileName) => readFile(fileName) ?? fromDisk(fileName);
  }
  const files = PACKAGES.flatMap((name) =>
    Object.values(namedEntries(name)).map((target) => join(ROOT, "packages", name, target)),
  );
  const program = ts.createProgram(files, options, host);
  const checker = program.getTypeChecker();
  const packages = new Map<PackageName, ApiBaseline>();
  const exportedTypes = new Set<ts.Symbol>();
  const references: Array<{ from: string; types: Set<ts.Symbol> }> = [];
  for (const name of PACKAGES) {
    const paths: Record<string, EntryCategory> = {};
    for (const key of Object.keys(packageExports(name))) paths[key] = categoryOf(name, key);
    const entries: Record<string, Record<string, string>> = {};
    for (const [key, target] of Object.entries(namedEntries(name))) {
      const source = program.getSourceFile(join(ROOT, "packages", name, target));
      const moduleSymbol = source && checker.getSymbolAtLocation(source);
      if (!moduleSymbol) throw new Error(key + " of @sdmx-surfer/" + name + " (" + target + ") is not a module");
      const supported = paths[key] === "supported";
      const exported: Record<string, string> = {};
      for (const symbol of checker.getExportsOfModule(moduleSymbol).sort((a, b) => a.name.localeCompare(b.name))) {
        const resolved = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const value = exportsValue(checker, symbol);
        if (!supported) {
          exported[symbol.name] = value ? "value" : "type";
          continue;
        }
        const record = portable(signature(checker, resolved, value));
        exported[symbol.name] = record;
        exportedTypes.add(resolved);
        references.push({ from: "@sdmx-surfer/" + name + key.slice(1) + " " + symbol.name, types: referencedTypes(checker, resolved, record) });
      }
      entries[key] = exported;
    }
    packages.set(name, { paths, entries });
  }
  const unexported = references.flatMap(({ from, types }) =>
    [...types].filter((type) => !exportedTypes.has(type)).map((type) =>
      from + " refers to " + type.name + " (" + portable(type.declarations?.[0]?.getSourceFile().fileName ?? "") + ")"),
  );
  return { packages, unexported };
}

export function baselineFile(name: PackageName): string {
  return join(ROOT, "packages", name, "api-baseline.json");
}

export function formatBaseline(baseline: ApiBaseline): string {
  return JSON.stringify(baseline, null, 2) + "\n";
}
