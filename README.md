# @get-snappy/oxlint-ember

Patched builds of [Oxlint](https://oxc.rs) and its type-aware backend [tsrs-lint](https://github.com/oxc-project/tsrs) with support for Ember's `.gts` and `.gjs` template-tag files.

Prebuilt native binaries are distributed on npm until upstream releases support `.gts` and `.gjs` natively.

## Supported platforms

| Platform | Package |
| --- | --- |
| macOS Apple Silicon (`darwin-arm64`) | `@get-snappy/oxlint-ember-darwin-arm64` |
| macOS Intel (`darwin-x64`) | `@get-snappy/oxlint-ember-darwin-x64` |
| Linux x64 (glibc ≥ 2.35) | `@get-snappy/oxlint-ember-linux-x64-gnu` |
| Linux arm64 (glibc ≥ 2.35) | `@get-snappy/oxlint-ember-linux-arm64-gnu` |
| Windows x64 (MSVC) | `@get-snappy/oxlint-ember-win32-x64-msvc` |

Requires Node.js `>=22.18.0`.

## Installation

Install `@get-snappy/oxlint-ember` as a dev dependency:

```bash
npm install --save-dev @get-snappy/oxlint-ember
```

Optional companion packages depending on what you use:

- **Type-aware linting of `.gts`/`.gjs` files**: install `ember-content-mapper` (used by `tsrs-lint` when `--run-external-code` is passed).
- **`eslint-plugin-ember` rules**: install `eslint-plugin-ember` and `rolldown`.

```bash
npm install --save-dev ember-content-mapper eslint-plugin-ember rolldown
```

## Usage

### 1. Add lint scripts to `package.json`

Add `oxlint-ember` to your project's lint scripts (replacing `eslint` in standard Ember `lint:js` scripts):

```json
{
  "scripts": {
    "lint:js": "oxlint-ember --type-aware --run-external-code",
    "lint:js:fix": "oxlint-ember --type-aware --run-external-code --fix"
  }
}
```

Then run them with your package manager (for example `pnpm lint:js` or `npm run lint:js`). Omit `--type-aware --run-external-code` if you only want syntax/AST rules without TypeScript type-checking.

#### Why `--run-external-code` is needed (and why it's safe)

`tsrs-lint` is a native TypeScript type-checker and does not parse Ember's `<template>` syntax directly. To type-check `.gts` and `.gjs` files, it invokes the content mapper configured in `tsconfig.json` (`ember-content-mapper` from your `node_modules`) to transform them into TypeScript first.

Because `contentMappers` executes a package named in `tsconfig.json`, Oxlint blocks it by default so linting an untrusted repository cannot silently run arbitrary programs. Passing `--run-external-code` opts into running those configured mappers. In your own project, it only runs the `ember-content-mapper` package you explicitly installed and listed in `tsconfig.json` — the same transform Glint (`@glint/ember-tsc`) already runs, and the same trust boundary as running ESLint plugins or build tools from `node_modules`. It does not execute the code being linted.

### 2. Configure `tsconfig.json` for type-aware `.gts`/`.gjs` linting

If you use `--type-aware --run-external-code`, register `ember-content-mapper` in `tsconfig.json`:

```json
{
  "contentMappers": [
    {
      "package": "ember-content-mapper",
      "extensions": [".gts", ".gjs"]
    }
  ]
}
```

### 3. Configure `.oxlintrc.json` (and `eslint-plugin-ember` rules)

`oxlint-ember` requires a `.oxlintrc.json` in your project root. To enable `eslint-plugin-ember` rules, add `@get-snappy/oxlint-ember/ember` to `jsPlugins`:

```json
{
  "jsPlugins": ["@get-snappy/oxlint-ember/ember"],
  "rules": {
    "ember/no-empty-glimmer-component-classes": "error",
    "ember/template-no-let-reference": "error"
  }
}
```

`oxlint-ember` automatically bundles only the `ember/*` rules enabled in `.oxlintrc.json` into `node_modules/.cache/oxlint-ember/ember.mjs` using `rolldown` (rebuilding automatically in under a second whenever `.oxlintrc.json` or `eslint-plugin-ember` changes). It applies a small set of compatibility patches for Oxlint's AST representation of `<template>` blocks, and fails loudly if an `eslint-plugin-ember` upgrade changes a patched line.

You can also pre-build the Ember rule bundle explicitly (for example before starting the language server):

```bash
node node_modules/@get-snappy/oxlint-ember/ember/build.mjs
```

#### Migrating an existing ESLint config

If your Ember project already uses an ESLint flat config (`eslint.config.*`), [`@oxlint/migrate`](https://github.com/oxc-project/oxlint-migrate) is a useful starting point to translate your core ESLint, `@typescript-eslint`, `import`, overrides, and ignore rules into `.oxlintrc.json`:

```bash
npx @oxlint/migrate --type-aware
```

A few Ember-specific things to fix up afterward:

- `@oxlint/migrate` does not know about `@get-snappy/oxlint-ember/ember` — it either skips `ember/*` rules or (with `--js-plugins`) points at raw `eslint-plugin-ember`, which lacks the `<template>` AST patches. Point `jsPlugins` at `@get-snappy/oxlint-ember/ember` instead and enable the `ember/*` rules you want.
- It only reads ESLint flat config (not legacy `.eslintrc.*`), and you still need to add `contentMappers` to `tsconfig.json` and update your `package.json` lint scripts as shown above.

### Editor / LSP integration

To run `oxlint-ember` as a language server in an editor with type-aware linting on `.gts` and `.gjs` files, configure your editor to launch:

```bash
oxlint-ember --lsp --run-external-code
```

Without `--run-external-code`, the language server still reports syntax and `ember/*` rules on `.gts`/`.gjs` files (and type-aware rules on `.ts` files), but skips `ember-content-mapper` for `.gts`/`.gjs` files.
### Plugin loading verification

A lint run fails if any plugin named in `.oxlintrc.json` did not actually load:

- Oxlint stops if a plugin file is missing or broken, or if the config names a rule the plugin does not define.
- `oxlint-ember` stops if there is no `.oxlintrc.json`, and hooks Node's module loader to verify every configured JS plugin loaded before exiting.

The language server (`--lsp`) skips the upfront config and plugin verification.

### Auto-fix (`--fix`)

Oxlint applies fixes once per pass, so where two fixes overlap it can leave code half-changed. When `--fix`, `--fix-suggestions`, or `--fix-dangerously` is passed, `oxlint-ember` repeats fixing up to 10 passes until files stop changing (matching ESLint's behavior), then runs a final reporting pass.

## Known differences from ESLint

Differences observed when comparing `oxlint-ember` against ESLint on Ember codebases:

ESLint reports these and Oxlint does not:

- Some unreachable code: the outer `catch` of a nested `try` whose inner `try` and `catch` both return, and a `catch` after an endless loop.
- Anything that depends on `/* eslint rule: … */`, `/* global x */`, or `/* eslint-env */` comments. Oxlint ignores them (`eslint-disable` comments work as usual).
- In non-module scripts: legacy octal escapes (`'\07'`, `'\1'`) and strict-mode reserved words as identifiers (e.g. `const package = 1`).
- In ES modules: redeclaring names that are browser or Node globals.

Oxlint reports these and ESLint does not:

- Unused TypeScript `private` class members.
- Redeclaring built-in globals (e.g. `var Object` or `const Map = require(…)`) in `.cjs` files.

Auto-fix differences:

- Oxlint does not auto-fix `no-regex-spaces`, `no-extra-boolean-cast`, or unused `eslint-disable` directives (it still reports them).
- Oxlint auto-fixes missing `{ cause: error }` for `preserve-caught-error` (which ESLint only offers as a suggestion).
- Nothing inside a `<template>` block is auto-fixed.

## Migrating back to official releases

This package exists to bridge the gap while upstream `oxlint` and `tsrs` do not support `.gts`/`.gjs` files. Whether — and how — upstream eventually ships that support is up to the Oxc team, not us.

If upstream does deliver `.gts`/`.gjs` support, the exact migration steps (packages, CLI flags, `tsconfig.json` / `.oxlintrc.json` config, and whether an Ember-specific wrapper for `eslint-plugin-ember` is still needed) will depend on how they choose to design and ship it. At that point, we will update this README with concrete migration instructions to move off `@get-snappy/oxlint-ember` onto the official releases.

## Building from source

Git tracks only the pinned upstream commits (`build/pins.json`), patches (`build/patches/`), and build scripts.

Prerequisites: `rustup`, Node.js `>=22.18.0`, and your platform's C/C++ toolchain (`cmake` is downloaded automatically on macOS if missing).

```bash
npm run build
```

Later runs do nothing until something in `build/` changes. To build `linux-x64` from macOS with Docker running, run:

```bash
node build/build.mjs linux-x64
```

Set `JOBS` to limit parallel Rust compile jobs. Intermediate build files live in `.work/` (~2.3 GB) and are safe to delete.

### Updating patches

Commit your changes to the `ember/gts-support` branch in local clones of `oxc` and `tsrs`, then run:

```bash
node update-patches.mjs --oxc <path-to-oxc> --tsrs <path-to-tsrs>
```

To rebase onto newer upstream commits, update `base`, `upstreamHead` (or `""` if merged), and `rust` in `build/pins.json` first.

## License

- `oxlint-ember` scripts and patches: [MIT](LICENSE)
- `oxc` / `oxlint` (patched build): [MIT](LICENSE-OXC) (see [THIRD-PARTY-LICENSE-OXC](THIRD-PARTY-LICENSE-OXC))
- `tsrs` / `tsrs-lint` (patched build): [Apache-2.0](LICENSE-TSRS) (see [NOTICE](NOTICE))
