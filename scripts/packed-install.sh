#!/usr/bin/env bash
# Installs the packages as an adopter would get them, from `npm pack`
# tarballs, into copies of the apps outside this repository, then checks each
# app works with nothing from the workspace: typecheck, `surfer check` (the
# app's configuration and route files, loaded by path outside Next), a
# webpack build, the package CSS in the build, no server-only text in browser
# bundles, and a Turbopack dev server answering the sign-in proxy.
#
#   scripts/packed-install.sh [reference] [pdh] [consumer]   (default: all three)
#
# consumer is examples/consumer: a neutral app that holds none of its
# generated files, with a community plugin published outside the
# @sdmx-surfer scope (examples/consumer/plugin, packed here too). It starts
# from an empty sync, runs `surfer routes sync` twice and fails unless the
# second run changes nothing, and checks the plugin's page and public API
# route on the dev server.
#
# PACKED_INSTALL_FROM=<directory of tarballs> makes consumer an upgrade: it
# installs the dependencies that have a tarball there first (a previous
# release's core and UI, and its plugin if the directory holds one), syncs on
# that release, then upgrades to this checkout's tarballs and syncs twice.
# There is no published release yet, so nothing passes it so far.
#
# PACKED_INSTALL_DIR keeps the copies for inspection (default: a temporary
# directory, removed afterwards; each app takes about 2 GB, so point it at a
# disk where /tmp is memory-backed). Builds are memory-hungry: run one at a time,
# and locally under a cap, e.g.
#   systemd-run --user --scope -q -p MemoryMax=6G scripts/packed-install.sh
# Run it from a clean checkout to check what a release would ship: it packs
# the working tree, uncommitted changes included.
#
# The checks belong to the packages; this script moves with them when the
# repositories split (docs/superpowers/specs/2026-12-06-phase-c-architecture.md).

set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
APPS=("$@")
[ ${#APPS[@]} -eq 0 ] && APPS=(reference pdh consumer)
WORK="${PACKED_INSTALL_DIR:-}"
if [ -z "$WORK" ]; then
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
fi
FROM="${PACKED_INSTALL_FROM:-}"

# Placeholders: the apps read these at import time, and nothing here reaches
# a database, a model or a mail provider.
export DATABASE_URL="postgres://user:password@localhost:5432/packed"
export POSTGRES_URL="$DATABASE_URL"
export AUTH_SECRET="packed-install-placeholder-secret-0123456789"
export NEXT_TELEMETRY_DISABLED=1

step() { printf '\n== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

if [ -n "$FROM" ]; then
  [ -d "$FROM" ] || fail "PACKED_INSTALL_FROM=$FROM is not a directory"
  FROM="$(cd "$FROM" && pwd)"
  compgen -G "$FROM/*.tgz" >/dev/null || fail "PACKED_INSTALL_FROM=$FROM holds no .tgz tarballs"
fi

# A fresh directory, so a kept PACKED_INSTALL_DIR never mixes in an older pack.
rm -rf "$WORK/pack"
mkdir -p "$WORK/pack"
step "Packing core, UI, Country Snapshots and the example plugin"
for package in packages/core packages/ui packages/country-snapshots examples/consumer/plugin; do
  (cd "$REPO/$package" && npm pack --silent --pack-destination "$WORK/pack" >/dev/null)
done
ls "$WORK/pack"

# Copies an app's own files: what an adopter's repository would hold.
copy_app() {
  local app="$1" dest="$2"
  case "$app" in
    reference)
      rsync -a --exclude node_modules --exclude .next --exclude tsconfig.tsbuildinfo --exclude next-env.d.ts "$REPO/apps/reference/" "$dest/"
      ;;
    pdh)
      mkdir -p "$dest"
      rsync -a --exclude .next \
        "$REPO"/{app,profiles,content,public,models} \
        "$REPO"/{surfer.config.ts,surfer.agent.ts,surfer.stack.ts,surfer.routes.ts,next.config.ts,proxy.ts,instrumentation-client.ts} \
        "$REPO"/{postcss.config.mjs,tsconfig.json,package.json,vercel.json} \
        "$dest/"
      ;;
    consumer)
      # The plugin reaches the app as its tarball, never as files.
      rsync -a --exclude /plugin --exclude node_modules --exclude .next --exclude tsconfig.tsbuildinfo --exclude next-env.d.ts "$REPO/examples/consumer/" "$dest/"
      ;;
    *) fail "unknown app $app (reference, pdh or consumer)" ;;
  esac
}

# Prints "name<TAB>absolute path" for each tarball in the directories given,
# the name read from the tarball's own package.json, so any package's
# tarball maps to its dependency name, whatever its scope.
tarball_names() {
  local dir file
  for dir in "$@"; do
    for file in "$dir"/*.tgz; do
      printf '%s\t%s\n' \
        "$(tar -xzOf "$file" package/package.json | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0, "utf8")).name)')" \
        "$file"
    done
  done
}

# Points the app's dependencies that have a tarball in the given directories
# at it (the first directory that has one wins) and drops the workspace
# declaration, so npm installs the app as a standalone project.
use_tarballs() {
  local manifest="$1"
  shift
  tarball_names "$@" | node --input-type=module -e '
    import { readFileSync, writeFileSync } from "node:fs";
    const manifestPath = process.argv[1];
    const tarballs = {};
    for (const line of readFileSync(0, "utf8").split("\n").filter(Boolean)) {
      const [name, file] = line.split("\t");
      tarballs[name] ??= file;
    }
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    delete manifest.workspaces;
    for (const field of ["dependencies", "devDependencies"]) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (tarballs[name]) manifest[field][name] = "file:" + tarballs[name];
      }
    }
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  ' "$manifest"
}

install_app() {
  (cd "$1" && npm install --no-audit --no-fund --loglevel=error)
}

# The consumer copy is a git repository, as an adopter's is, so what each
# sync changed is a plain `git status`.
git_app() {
  git -C "$1" -c init.defaultBranch=main -c user.name=packed-install -c user.email=packed-install@invalid -c commit.gpgsign=false "${@:2}"
}
snapshot() {
  git_app "$1" add -A
  git_app "$1" commit -q --allow-empty -m "$2"
}

# The upgrade an adopter runs: sync, then sync again; the second must find
# nothing to write, remove or rewrite, tsconfig.json included.
sync_twice() {
  local dir="$1" output
  step "consumer: routes sync"
  (cd "$dir" && npx surfer routes sync)
  echo "-- changed by this sync:"
  git_app "$dir" status --short
  snapshot "$dir" "first sync"

  step "consumer: routes sync again, which must change nothing"
  output="$(cd "$dir" && npx surfer routes sync)"
  echo "$output"
  if [ -n "$(git_app "$dir" status --porcelain)" ]; then
    git_app "$dir" status --short
    git_app "$dir" --no-pager diff
    fail "consumer: the second sync changed the app"
  fi
  grep -qx "Route files are up to date." <<<"$output" || fail "consumer: the second sync did not report the files up to date"
  echo "The second sync changed nothing."
}

check_app() {
  local app="$1" dir="$WORK/$1" port="$2" secret="$3"

  step "$app: copying"
  rm -rf "$dir"
  copy_app "$app" "$dir"

  local verb="installing"
  if [ "$app" = consumer ]; then
    git_app "$dir" init -q
    snapshot "$dir" "the app's own files"
    if [ -n "$FROM" ]; then
      step "consumer: installing the previous release from $FROM"
      use_tarballs "$dir/package.json" "$FROM" "$WORK/pack"
      install_app "$dir"
      (cd "$dir" && npx surfer routes sync)
      snapshot "$dir" "previous release, synced"
      verb="upgrading"
    fi
  fi

  step "$app: $verb from this checkout's tarballs"
  use_tarballs "$dir/package.json" "$WORK/pack"
  install_app "$dir"
  [ -L "$dir/node_modules/@sdmx-surfer/core" ] && fail "$app: core is a link, not an installed package"
  if [ "$app" = consumer ]; then
    [ -L "$dir/node_modules/@example/hello" ] && fail "consumer: the plugin is a link, not an installed package"
    snapshot "$dir" "$verb"
    sync_twice "$dir"
  fi

  step "$app: typecheck"
  (cd "$dir" && npx tsc --noEmit)

  step "$app: surfer check"
  (cd "$dir" && npx surfer check)

  step "$app: webpack build"
  (cd "$dir" && npx next build --webpack)

  step "$app: package CSS in the build"
  local css
  css="$(cat "$dir"/.next/static/css/*.css)"
  grep -q -- "--color-primary" <<<"$css" || fail "$app: UI's tokens are missing from the CSS"
  grep -q "sdmx-scope" <<<"$css" || fail "$app: UI's dashboard rules are missing from the CSS"
  # A utility used only by a UI package component: proves the app's
  # @source scanning reaches into the installed package.
  grep -qF -- "lg\\:w-\\[46\\%\\]" <<<"$css" || fail "$app: utilities from UI package components are missing from the CSS"
  if [ "$app" = pdh ]; then
    grep -q "snapshot-value" <<<"$css" || fail "pdh: the plugin's CSS is missing"
  fi

  step "$app: no server-only text in browser bundles"
  [ -n "$secret" ] || fail "$app: no server-only marker to look for (this script's bug)"
  if grep -rqF -- "$secret" "$dir/.next/static"; then
    fail "$app: the browser bundles contain server-only text: $secret"
  fi

  step "$app: Turbopack dev server"
  (cd "$dir" && npx next dev --turbopack -p "$port" >"$dir/dev.log" 2>&1) &
  local dev=$!
  local ready=""
  for _ in $(seq 1 90); do
    if curl -s -o /dev/null "http://localhost:$port/login"; then ready=1; break; fi
    sleep 1
  done
  local login home hello="" hello_api=""
  login="$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "http://localhost:$port/login")"
  home="$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "http://localhost:$port/")"
  if [ "$app" = consumer ]; then
    hello="$(curl -s -o /dev/null -w '%{http_code}' --max-time 120 "http://localhost:$port/hello")"
    hello_api="$(curl -s --max-time 120 "http://localhost:$port/api/hello")"
  fi
  pkill -P "$dev" 2>/dev/null || true
  kill "$dev" 2>/dev/null || true
  wait "$dev" 2>/dev/null || true
  [ -n "$ready" ] || { tail -20 "$dir/dev.log"; fail "$app: the dev server did not start"; }
  [ "$login" = 200 ] || { tail -20 "$dir/dev.log"; fail "$app: /login answered $login"; }
  [ "$home" = 307 ] || { tail -20 "$dir/dev.log"; fail "$app: / answered $home, not the sign-in redirect"; }
  echo "/login 200, / 307"
  if [ "$app" = consumer ]; then
    # The plugin's page is behind sign-in; its API route is one of its
    # publicPaths, which the app approves in surfer.routes.ts, so the proxy
    # lets it through and the app's module answers.
    [ "$hello" = 307 ] || { tail -20 "$dir/dev.log"; fail "consumer: /hello answered $hello, not the sign-in redirect"; }
    grep -qF '"greeting":"Hello from an example statistics office"' <<<"$hello_api" ||
      { tail -20 "$dir/dev.log"; fail "consumer: /api/hello answered $hello_api"; }
    echo "/hello 307, /api/hello $hello_api"
  fi

  step "$app: passed"
}

# Server-only text: the agent's identity (core's default, which the reference
# and consumer apps keep), and for PDH a URL template from the snapshot
# catalogue.
default_identity() {
  node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").match(/identity:\s*"([^"]{30,})/)[1].slice(0, 40))' "$REPO/packages/core/src/profile/define-agent.ts"
}

for app in "${APPS[@]}"; do
  case "$app" in
    reference) check_app reference 3301 "$(default_identity)" ;;
    pdh) check_app pdh 3302 "$(node -e 'process.stdout.write(require("fs").readFileSync(process.argv[1], "utf8").match(/"apiUrlTemplate":\s*"([^"]+)"/)[1])' "$REPO/content/country-snapshots/catalogue.generated.ts")" ;;
    consumer) check_app consumer 3303 "$(default_identity)" ;;
    *) fail "unknown app $app (reference, pdh or consumer)" ;;
  esac
done
printf '\nAll packed installs passed.\n'
