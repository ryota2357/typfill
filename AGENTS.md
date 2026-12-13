# AGENTS.md

Typfill is a SvelteKit + Tailwind app that runs Typst entirely in the browser, via WASM in a Web Worker, to generate PDFs from form-driven templates (Japanese 履歴書 / 請求書 / 送付状). It ships as a static SPA on Cloudflare Workers static assets, with no server runtime.

## Commands

```sh
pnpm dev            # Vite dev server
pnpm build          # production build → build/
pnpm test           # vitest run, both projects; `pnpm vitest run <file>` for one
pnpm typecheck      # svelte-check, NOT tsc
pnpm check          # Biome lint+format check (read-only); check:write to fix
```

- CI runs `typecheck`, `check`, `test` and `build`; run all four before committing.
- Use `pnpm` only; `npm` is not on PATH. Node and pnpm come from the Nix devshell (`flake.nix`, loaded by direnv).
- Vitest runs two projects: `*.svelte.spec.ts` files run in a browser (Playwright/Chromium), and all other `*.spec.ts` files run in Node. Name a test `.svelte.spec.ts` only when it mounts a component or needs a browser.
- Playwright browsers live inside `node_modules` (`PLAYWRIGHT_BROWSERS_PATH=0`). After bumping `playwright`, run `pnpm exec playwright install chromium`, or client tests fail with "Executable doesn't exist".
- Deploy runs in CI (`.github/workflows/deploy.yaml`): `scripts/upload-assets.mjs` uploads the binary assets to R2, then `cf deploy ./build` deploys the static build. `cloudflare.config.ts` is hand-written because `cf migrate` does not support SvelteKit projects, and this app deploys as an assets-only Worker.

## Architecture

```
Form (Svelte 5 runes)  →  codegen.ts (data → main.typ string)  →  Worker (Typst WASM compile → SVG / PDF)
```

- **Templates** (`src/lib/templates/<name>/`): consumers import only `index.ts` (`import * as template from "#lib/templates/<name>/index.ts"`); keep every other file in the directory private to it. In `schema.ts`, derive `TemplateProps` from the predicate (`PredicateType<typeof isTemplateProps>`) instead of writing a parallel type.
- **Typst sources** (`src/lib/templates/<name>/template/`) are git submodules of `ryota2357/typst-<name>-template` (fresh clones require `git submodule update --init`). Edit `.typ` files upstream; in this repo, only bump the submodule pointer, and update `codegen.ts`/`schema.ts` when the call surface changes.
- **Adding a template** touches the submodule, `index.ts`/`schema.ts`/`codegen.ts`/`compile.ts`, `registry.ts`, and a `src/routes/<name>/` page that calls `createTemplateState(template, fresh)`. Per-template section components live in `src/routes/<name>/sections/`, never in `lib/`.
- **Codec** (`src/lib/templates/codec.ts`) is the single serializer for both localStorage autosave and share-URL fragments. Fields that must not leave the device go through `sanitizeForShare` (the resume template drops 写真).
- **Typst worker**: `src/lib/typst/worker.ts` is the only module that may import `@myriaddreamin/typst.ts`. WASM can't be interrupted, so a timeout terminates the worker and the client recreates it lazily. It stays single-threaded so no COOP/COEP headers are needed and plain static hosting works.
- **External binary assets**: the compiler/renderer WASM and the font exceed Cloudflare's 25 MiB per-file limit, so they live in R2. `scripts/external-assets.mjs` is the single manifest read by both `vite.config.ts` (which injects `__*_URL__` defines) and the uploader, so URLs and uploaded keys can't drift. In dev a Vite middleware serves the same files, so no R2 access is needed. To add an asset, add a manifest entry and a `__*_URL__` define, then declare and use the constant in `worker.ts`.
- **Routing**: `src/routes/+layout.ts` sets `ssr = false; prerender = true` for all routes, because template routes restore form state from localStorage and build-time HTML would cause a hydration mismatch. Only the top page (`src/routes/+page.ts`) opts back into `ssr = true`, so its title and meta description are included in the static HTML. `adapter-static`'s `fallback: "404.html"` plus `notFoundHandling: "404-page"` in `cloudflare.config.ts` serve a real 404 for unknown paths.

## Security boundary

User input becomes Typst source at compile time, and compiled output becomes rendered SVG. Two security layers contain these attack surfaces; preserve both.

**1. Embedding strings into `.typ`:** `src/lib/typst/escape.ts` is the only sanctioned path. Classify every new field and choose the matching helper; otherwise the field enables compile-time code execution or renders user text as markup:

- `plainMarkupLit`: plain data fields (name, address, timeline entries…). Escapes all markup-significant characters so a stray `== 見出し` in a name doesn't render as a heading.
- `rawMarkupLit`: opt-in free-text fields whose form control (`MarkupField`) tells users Typst markup is supported. Emits `eval(…, mode: "markup")`, allowing full markup including arbitrary compile-time code. This is intended for these fields; user input is opaque to the outer parser so it stays contained.
- `stringLit`: Typst `"…"` literals (VFS paths like `写真: "/vfs/photo.png"`).

Lengths go through the `LENGTH_PATTERN` whitelist in `resume/codegen.ts`.

**2. Rendering the SVG (`SandboxedSvg.svelte`):** the SVG is shown in an `<iframe sandbox>` without `allow-scripts` or `allow-same-origin`. `rawMarkupLit` lets Typst emit arbitrary SVG (script tags, `javascript:` links, foreignObject HTML), but the iframe neutralizes it and isolates it from the parent origin. Any new SVG-rendering path must keep this boundary or a crafted share URL can inject scripts (XSS).

## Conventions

- Domain field names are intentionally Japanese throughout schema/codegen/Typst params (`氏名`, `現住所`, `免許・資格`). Don't latinize them.
- Svelte 5 runes are enabled globally. Files that use `$state` outside a component must be `.svelte.ts`. SvelteKit 3 has no `svelte.config.js`; compiler options live in the `sveltekit()` plugin in `vite.config.ts`.
- Import `src/lib` as `#lib/*` (Node subpath imports in `package.json`; SvelteKit 3 dropped `$lib`). Every specifier, relative ones included, must include its file extension (`#lib/templates/url.ts`, `./worker.ts?worker`); Biome's `useImportExtensions` enforces it.
- Comments explain _why_ (constraints, security boundaries, non-obvious bugs); the code itself shows _what_.
