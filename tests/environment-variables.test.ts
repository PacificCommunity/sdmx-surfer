import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ENVIRONMENT_VARIABLES } from "@sdmx-surfer/core/internal/environment-variables";

// The environment variable names are public API (environment-variables.ts),
// so the registry must be exactly what the code reads. Every read is found
// with the TypeScript parser, as the gateway-contract test finds gateway
// calls: `process.env.NAME`, `process.env["NAME"]`, the same on a parameter
// or variable typed as an environment (`env: Environment`), and destructuring
// of one. A read whose name is not a literal is followed to the literals
// that reach it: a helper's parameter to the arguments of its calls in that
// file, a constant to its value, a table lookup (`TABLE[key]`) to the
// table's values, and a property (`config.key.envVar`) to every literal
// assigned to that property. A read none of these resolves fails the test.

const ROOT = process.cwd();

/** The packages, and each app's own modules: its configuration, profile, routes and content. */
const SCANNED = [
  "packages/core/src",
  "packages/ui/src",
  "packages/country-snapshots/src",
  "app",
  "profiles",
  "content",
  "apps/reference/app",
  "apps/reference/profile",
  ...["", "apps/reference/"].flatMap((app) =>
    [
      "surfer.config.ts",
      "surfer.agent.ts",
      "surfer.routes.ts",
      "surfer.stack.ts",
      "next.config.ts",
      "proxy.ts",
      "instrumentation-client.ts",
    ].map((file) => app + file),
  ),
];

/**
 * The registry itself: it reads whichever registered name it is asked about
 * (alias and typo warnings), so following its reads would count every name
 * as read.
 */
const UNSCANNED = new Set(["packages/core/src/environment-variables.ts"]);

/** Type annotations that make a parameter or variable an environment. */
const ENVIRONMENT_TYPES = new Set([
  "Environment",
  "NodeJS.ProcessEnv",
  "Record<string,string|undefined>",
  "Readonly<Record<string,string|undefined>>",
]);

function sourceFiles(path: string): string[] {
  const full = join(ROOT, path);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return [full];
  return readdirSync(full).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules") return [];
    const child = join(full, name);
    if (statSync(child).isDirectory()) return sourceFiles(relative(ROOT, child));
    return /\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts") ? [child] : [];
  });
}

const sources = new Map<string, ts.SourceFile>();

function parse(file: string): ts.SourceFile {
  let source = sources.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    sources.set(file, source);
  }
  return source;
}

function where(node: ts.Node): string {
  const source = node.getSourceFile();
  return relative(ROOT, source.fileName) + ":" + (source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
}

function unwrap(node: ts.Expression): ts.Expression {
  let expression = node;
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isNonNullExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression)
  ) {
    expression = expression.expression;
  }
  return expression;
}

function isProcessEnv(node: ts.Expression): boolean {
  const expression = unwrap(node);
  return (
    ts.isPropertyAccessExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    expression.expression.text === "process" &&
    expression.name.text === "env"
  );
}

type Declaration = ts.ParameterDeclaration | ts.VariableDeclaration | ts.ImportSpecifier;

/** The parameter, variable or import an identifier names, by lexical scope (syntax only). */
function declarationOf(identifier: ts.Identifier): Declaration | undefined {
  const name = identifier.text;
  for (let scope: ts.Node | undefined = identifier.parent; scope !== undefined; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      const parameter = scope.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text === name);
      if (parameter !== undefined) return parameter;
    }
    if (ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isModuleBlock(scope)) {
      for (const statement of scope.statements) {
        if (ts.isVariableStatement(statement)) {
          const variable = statement.declarationList.declarations.find(
            (d) => ts.isIdentifier(d.name) && d.name.text === name,
          );
          if (variable !== undefined) return variable;
        }
        const bindings = ts.isImportDeclaration(statement) ? statement.importClause?.namedBindings : undefined;
        if (bindings !== undefined && ts.isNamedImports(bindings)) {
          const specifier = bindings.elements.find((element) => element.name.text === name);
          if (specifier !== undefined) return specifier;
        }
      }
    }
  }
  return undefined;
}

/** An expression that is the environment: process.env, or a name declared as one. */
function isEnvironment(node: ts.Expression): boolean {
  const expression = unwrap(node);
  if (isProcessEnv(expression)) return true;
  if (!ts.isIdentifier(expression)) return false;
  const declaration = declarationOf(expression);
  if (declaration === undefined || ts.isImportSpecifier(declaration)) return false;
  const type = declaration.type?.getText().replace(/\s+/g, "");
  return (
    (type !== undefined && ENVIRONMENT_TYPES.has(type)) ||
    (declaration.initializer !== undefined && isProcessEnv(declaration.initializer))
  );
}

/** Every string literal assigned to `property` in an object literal, across the scanned files. */
function propertyValues(property: string): string[] {
  return FILES.flatMap((file) => {
    const values: string[] = [];
    const visit = (node: ts.Node): void => {
      if (
        ts.isPropertyAssignment(node) &&
        (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
        node.name.text === property &&
        ts.isStringLiteralLike(node.initializer)
      ) {
        values.push(node.initializer.text);
      }
      ts.forEachChild(node, visit);
    };
    visit(parse(file));
    return values;
  });
}

/** The string values of the object literal a constant table is declared with, in this file or one it imports. */
function tableValues(identifier: ts.Identifier): string[] | null {
  const declaration = declarationOf(identifier);
  let variable: ts.VariableDeclaration | undefined;
  if (declaration !== undefined && ts.isVariableDeclaration(declaration)) {
    variable = declaration;
  } else if (declaration !== undefined && ts.isImportSpecifier(declaration)) {
    const specifier = declaration.parent.parent.parent.moduleSpecifier;
    if (!ts.isStringLiteral(specifier) || !specifier.text.startsWith(".")) return null;
    const target = resolve(dirname(declaration.getSourceFile().fileName), specifier.text);
    const file = [target + ".ts", target + ".tsx", join(target, "index.ts")].find(existsSync);
    if (file === undefined) return null;
    const exported = (declaration.propertyName ?? declaration.name).text;
    variable = parse(file)
      .statements.filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find((d) => ts.isIdentifier(d.name) && d.name.text === exported);
  }
  const table = variable?.initializer === undefined ? undefined : unwrap(variable.initializer);
  if (table === undefined || !ts.isObjectLiteralExpression(table)) return null;
  const values: string[] = [];
  for (const property of table.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isStringLiteralLike(property.initializer)) return null;
    values.push(property.initializer.text);
  }
  return values;
}

/** The function a parameter belongs to, by the name it is called with; undefined when exported or anonymous. */
function functionName(parameter: ts.ParameterDeclaration): string | undefined {
  const owner = parameter.parent;
  if (ts.isFunctionDeclaration(owner) && owner.name !== undefined) {
    const exported = owner.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    return exported ? undefined : owner.name.text;
  }
  if ((ts.isArrowFunction(owner) || ts.isFunctionExpression(owner)) && ts.isVariableDeclaration(owner.parent)) {
    const statement = owner.parent.parent.parent;
    const exported = ts.isVariableStatement(statement) && statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    return !exported && ts.isIdentifier(owner.parent.name) ? owner.parent.name.text : undefined;
  }
  return undefined;
}

/** The names a key expression can hold, or null when they cannot be read from the code. */
function keyNames(node: ts.Expression, seen: Set<ts.Node> = new Set()): string[] | null {
  const expression = unwrap(node);
  if (seen.has(expression)) return [];
  seen.add(expression);
  if (ts.isStringLiteralLike(expression)) return [expression.text];
  if (ts.isConditionalExpression(expression)) {
    const whenTrue = keyNames(expression.whenTrue, seen);
    const whenFalse = keyNames(expression.whenFalse, seen);
    return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    const values = propertyValues(expression.name.text);
    return values.length > 0 ? values : null;
  }
  if (ts.isElementAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    return tableValues(expression.expression);
  }
  if (!ts.isIdentifier(expression)) return null;
  const declaration = declarationOf(expression);
  if (declaration === undefined || ts.isImportSpecifier(declaration)) return null;
  if (ts.isVariableDeclaration(declaration)) {
    return declaration.initializer === undefined ? null : keyNames(declaration.initializer, seen);
  }
  // A helper's parameter: the arguments its calls in this file pass.
  const name = functionName(declaration);
  if (name === undefined) return null;
  const index = declaration.parent.parameters.indexOf(declaration);
  const names: string[] = [];
  let calls = 0;
  let unresolved = false;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) {
      calls++;
      const argument = node.arguments[index];
      const found = argument === undefined ? null : keyNames(argument, seen);
      if (found === null) unresolved = true;
      else names.push(...found);
    }
    ts.forEachChild(node, visit);
  };
  visit(declaration.getSourceFile());
  return calls > 0 && !unresolved ? names : null;
}

interface Reads {
  /** Each name read, with where. */
  names: Array<{ name: string; where: string }>;
  /** Reads whose name the scan cannot follow to a literal. */
  unresolved: string[];
}

function environmentReads(file: string): Reads {
  const reads: Reads = { names: [], unresolved: [] };
  const read = (names: string[] | null, node: ts.Node): void => {
    if (names === null) reads.unresolved.push(where(node));
    else for (const name of names) reads.names.push({ name, where: where(node) });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && isEnvironment(node.expression)) {
      read([node.name.text], node);
    } else if (ts.isElementAccessExpression(node) && isEnvironment(node.expression)) {
      read(keyNames(node.argumentExpression), node);
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer !== undefined &&
      isEnvironment(node.initializer)
    ) {
      for (const element of node.name.elements) {
        const key = element.propertyName ?? element.name;
        read(ts.isIdentifier(key) || ts.isStringLiteral(key) ? [key.text] : null, element);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file));
  return reads;
}

const FILES = SCANNED.flatMap(sourceFiles).filter((file) => !UNSCANNED.has(relative(ROOT, file)));
const READS = FILES.map(environmentReads);
const NAMES = READS.flatMap((reads) => reads.names);
const READ = new Set(NAMES.map(({ name }) => name));

const TEST_READ = new Set(
  sourceFiles("tests").flatMap((file) => environmentReads(file).names.map(({ name }) => name)),
);

const REGISTERED = new Map(ENVIRONMENT_VARIABLES.map((variable) => [variable.name, variable]));

describe("the environment variable registry against the code", () => {
  it("finds the reads", () => {
    expect(READ.size).toBeGreaterThan(40);
  });

  it("can name every variable the code reads", () => {
    expect(READS.flatMap((reads) => reads.unresolved)).toEqual([]);
  });

  it("registers every variable the code reads", () => {
    const unregistered = NAMES.filter(({ name }) => !REGISTERED.has(name)).map(({ name, where }) => where + ": " + name);
    expect(unregistered).toEqual([]);
  });

  it("registers only variables the code reads, or a library reads for it", () => {
    const unread = ENVIRONMENT_VARIABLES.filter(
      (variable) => variable.status !== "test" && variable.readBy === undefined && !READ.has(variable.name),
    ).map((variable) => variable.name);
    expect(unread).toEqual([]);
  });

  it("marks a variable read by a library only when the code does not read it", () => {
    const readByCode = ENVIRONMENT_VARIABLES.filter((variable) => variable.readBy !== undefined && READ.has(variable.name));
    expect(readByCode.map((variable) => variable.name)).toEqual([]);
  });

  it("keeps test variables to the tests", () => {
    const tests = ENVIRONMENT_VARIABLES.filter((variable) => variable.status === "test");
    expect(tests.filter((variable) => READ.has(variable.name)).map((variable) => variable.name)).toEqual([]);
    expect(tests.filter((variable) => !TEST_READ.has(variable.name)).map((variable) => variable.name)).toEqual([]);
  });
});

describe("the environment variable registry", () => {
  it("lists each name once", () => {
    expect(REGISTERED.size).toBe(ENVIRONMENT_VARIABLES.length);
  });

  it("points each alias at a stable variable", () => {
    const broken = ENVIRONMENT_VARIABLES.flatMap((variable) =>
      variable.status === "alias" && REGISTERED.get(variable.canonical)?.status !== "stable" ? [variable.name] : [],
    );
    expect(broken).toEqual([]);
  });

  it("names a stable variable as each deprecated one's replacement", () => {
    const broken = ENVIRONMENT_VARIABLES.flatMap((variable) =>
      variable.status === "deprecated" && REGISTERED.get(variable.replacement.split("=")[0])?.status !== "stable"
        ? [variable.name]
        : [],
    );
    expect(broken).toEqual([]);
  });

  it("is published, every name a deployment sets exactly, in docs/environment-variables.md", () => {
    const doc = readFileSync(join(ROOT, "docs/environment-variables.md"), "utf8");
    const listed = [...doc.matchAll(/^\|\s*`([A-Z][A-Z0-9_]*)`/gm)].map((match) => match[1]);
    const published = ENVIRONMENT_VARIABLES.filter(
      (variable) => variable.status !== "platform" && variable.status !== "test",
    ).map((variable) => variable.name);
    expect([...listed].sort()).toEqual([...published].sort());
  });

  it("publishes the deprecated variables in their own section, with their replacement", () => {
    const doc = readFileSync(join(ROOT, "docs/environment-variables.md"), "utf8");
    const section = doc.split(/^## Deprecated$/m)[1]?.split(/^## /m)[0] ?? "";
    const missing = ENVIRONMENT_VARIABLES.flatMap((variable) =>
      variable.status === "deprecated" &&
      !new RegExp("^\\|\\s*`" + variable.name + "`.*`" + variable.replacement + "`", "m").test(section)
        ? [variable.name]
        : [],
    );
    expect(missing).toEqual([]);
  });

  it("covers every variable .env.example sets", () => {
    const example = readFileSync(join(ROOT, ".env.example"), "utf8");
    const set = [...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((match) => match[1]);
    expect(set.filter((name) => !REGISTERED.has(name))).toEqual([]);
  });
});
