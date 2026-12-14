# @sdmx-surfer/ui

The pages, components and styles of SDMx Surfer, an app for building
dashboards on official SDMx statistics by describing them in conversation:
the builder and its chat, the dashboard renderer and its exports, the
gallery, the account and admin pages, and the stylesheet your palette
themes.

It runs on [`@sdmx-surfer/core`](https://www.npmjs.com/package/@sdmx-surfer/core),
the server side, inside a Next.js 16 app of your own that holds your
configuration.

## Install

UI depends on exactly one core release: the one with its own version. Install
both at the same version:

```bash
npm install --save-exact @sdmx-surfer/core@<version> @sdmx-surfer/ui@<version>
```

Start from the reference app rather than an empty project: it carries the
configuration files, the peer dependencies (Next.js, React, the AI SDK and
the charting library) and the files `npx surfer routes sync` writes.
[Deploying your own SDMx Surfer](https://github.com/PacificCommunity/sdmx-surfer/blob/main/docs/manuals/deploying-your-own-surfer.md)
walks through it, from the services you need to a running deployment.

The package ships its TypeScript and CSS sources and needs Node.js 22.12 or
later. Import it only through the entries listed in `exports`; anything
under `internal/` may change in any release.

## Licence

The code is licensed under the PolyForm Noncommercial License 1.0.0
(`LICENSE`). A commercial organisation deploying it, for example for a
statistics office, needs the agreement of the Pacific Community (SPC).
