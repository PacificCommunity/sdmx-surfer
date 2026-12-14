# @sdmx-surfer/core

The server side of SDMx Surfer, an app for building dashboards on official
SDMx statistics by describing them in conversation: the agent loop and its
connection to an SDMx MCP gateway, the dashboard schema and its safety
checks, sign-in and admission, the database schema and migrations, the
profile and plugin contracts, and the `surfer` command.

It is used together with [`@sdmx-surfer/ui`](https://www.npmjs.com/package/@sdmx-surfer/ui),
the pages and components, inside a Next.js 16 app of your own that holds your
configuration.

## Install

Core and UI are released together at matching versions, and UI depends on
exactly one core release, so install both at the same version:

```bash
npm install --save-exact @sdmx-surfer/core@<version> @sdmx-surfer/ui@<version>
```

Start from the reference app rather than an empty project: it carries the
configuration files, the peer dependencies (Next.js, React and the charting
library) and the files `npx surfer routes sync` writes.
[Deploying your own SDMx Surfer](https://github.com/PacificCommunity/sdmx-surfer/blob/main/docs/manuals/deploying-your-own-surfer.md)
walks through it, from the services you need to a running deployment, and
[the environment variables](https://github.com/PacificCommunity/sdmx-surfer/blob/main/docs/environment-variables.md)
lists every setting.

The package ships its TypeScript sources and needs Node.js 22.12 or later.
Import it only through the entries listed in `exports`; anything under
`internal/` may change in any release.

## Licence

The code is licensed under the PolyForm Noncommercial License 1.0.0
(`LICENSE`). A commercial organisation deploying it, for example for a
statistics office, needs the agreement of the Pacific Community (SPC).
