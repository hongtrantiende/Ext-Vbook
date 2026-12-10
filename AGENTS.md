# Repository agent guidance

Canonical, vendor-neutral instructions for all AI agents working in this repository. Every compatibility file (`.qoder/skills/vbook-extensions/SKILL.md`) points here. Do not duplicate these rules elsewhere.

## Engineering principles

- **Think before coding**: State assumptions explicitly. When requirements are ambiguous or multiple interpretations exist, surface tradeoffs and ask before editing.
- **Simplicity first**: Write the minimum code that solves the problem. Avoid speculative abstractions, unused configurability, or changes outside the request.
- **Surgical changes**: Touch only files and lines directly tied to the task. Match existing style and leave unrelated code intact.
- **Goal-driven verification**: Define concrete success criteria and verify every change with real commands or live tests before reporting completion.

## Mandatory repository rules

1. Read relevant documentation and rules before creating or editing code.
2. Clean up temporary logs and test artifacts after running experiments.
3. Ask for explicit user confirmation before committing or pushing to GitHub.
4. **Source vs. public distribution split**:
   - Develop, edit, validate, and test extension source (`plugin.json`, `src/`, `icon.png`) strictly inside `extensions-src/<type>/<slug>/` (which is gitignored).
   - Keep `extensions/<type>/<slug>/` (public, tracked) strictly limited to `plugin.zip` and `icon.png` — never place `plugin.json` or `src/` inside `extensions/`.
   - All published `plugin.zip` packages must be encrypted via `npm run encrypt:pipeline -- extensions-src/<type>/<slug> [--v1|--v2] --publish` (`--v1` default, `--v2` for specific extensions). The maintainer runs publication encryption/builds manually unless explicitly requested.
5. Increment `metadata.version` by `1` in `extensions-src/<type>/<slug>/plugin.json` before preparing an extension release, and rebuild the root catalog with `npm run build:catalog`.
6. Never read or commit `.env` secrets or per-machine `servers.json` files.

## vBook extension work

For any task that creates, fixes, tests, audits, refactors, builds, or installs a vBook extension, use the canonical skill at [`.agents/skills/vbook-extensions/SKILL.md`](.agents/skills/vbook-extensions/SKILL.md):

1. Read `SKILL.md` completely before editing an extension.
2. Read only the matching mode file under `.agents/skills/vbook-extensions/modes/` (`create`, `fix`, `test`, `audit`, or `refactor`).
3. Keep `docs/extension-api.md` and `.agents/skills/vbook-extensions/reference/extension-api.md` identical.
4. Test, build, and install through `.agents/skills/vbook-extensions/scripts/vbook.js` (or `npm run vbook:*`).
5. Never infer permission to build, install, commit, push, delete, or publish from a request limited to review, documentation, testing, or source edits.
6. When installing or updating a source on a physical device, read [docs/VBOOK_DEVICE_CONNECTION.md](docs/VBOOK_DEVICE_CONNECTION.md) first: the phone app's web service exposes only `/api/...` (the `/extension/*` dev-server routes are absent), and `POST /api/settings/sources/import` resets the whole source registry while `install {"path": <zip url>}` is safe.

## Rhino runtime constraints (ES6 safe subset)

Extension scripts (`src/*.js`) run inside vBook's Rhino JavaScript engine, not Node.js:

- **Pure JavaScript only**: Do not use `require()`, `import`/`export`, or Node packages in `src/*.js`. Dependencies in `package.json` are for local CLI tooling only.
- **Use `let` or `var` only**: Never use `const` in `src/*.js` because Rhino frequently raises runtime or syntax errors with `const`.
- **Avoid unsupported syntax**: Do not use `async`/`await`, `Promise`, optional chaining (`?.`), nullish coalescing (`??`), object or array spread (`{...a}`, `[...a]`), `Array.prototype.flat`/`flatMap`, `String.prototype.matchAll`, default parameters, or numeric separators.
- **Never redeclare config keys**: Keys from `plugin.json.config` (such as `DOMAIN`) are injected by the host app. Use `load('config.js')` and `BASE_URL`.
- **Guard host and HTTP calls**: Always check `response.ok` before `.html()`, `.json()`, or `.text()`. Coerce Java strings with `+ ""`. Always close `Engine.newBrowser()` in `try { ... } finally { browser.close(); }`. Avoid unstable jsoup helpers (`tagName()`, `is()`, `tag()`, `doc.body()`).

## CLI quick reference

Official REST-API CLI:

- Connect to device server: `npm run vbook:connect`
- Run script test: `npm run vbook:test -- <ext-folder> <script.js> [args...]`
- Audit repository or subset: `npm run vbook:testall -- [ext...] [--query <kw>] [--json report.json]`
- Install to device app: `npm run vbook:install -- <ext-folder>`
- Package ZIP: `npm run vbook:build -- <ext-folder> [out.zip]`

Local repository tooling:

- Scaffold extension: `npm run ext:create -- --name <name> --source <url> --type <novel|comic|chinese_novel|video|audio|news|forum|tts|translate|ai>` (`chinese_novel` scaffolds from the `novel` template)
- Edit metadata / bump version: `npm run ext:edit -- --plugin <ext-folder> [--bump-version]`
- Validate manifest and Rhino AST: `npm run ext:validate -- --plugin <ext-folder>`
- Suggest selectors from a live page: `node tools/cli/index.js analyze <url>`
- Rebuild root catalog: `npm run build:catalog`
- Verify catalog and ZIP integrity: `npm run ext:verify`
- Sync upstream skill and templates: `npm run skill:sync` (upstream wording reintroduces the `.claude` pointer line in `.agents/skills/vbook-extensions/SKILL.md` — repoint it to `.qoder/skills/vbook-extensions/SKILL.md` after every sync)

## Remote dev server (Caddy + cloudflared)

`scripts/vbook.js` sends HTTP Basic auth when the server URL carries userinfo (`https://user:pass@host`), or when `VBOOK_AUTH_USER` / `VBOOK_AUTH_PASS` are set in the environment; every printed URL is redacted. Keep credentials in `servers.json` or `.env` only — both are gitignored. Never put a URL with credentials, a password, or an access code in `AGENTS.md`, `README.md`, or any other tracked file.

Symptom map for a remote server: `401` = wrong/rotated password (ask for a fresh credential block); `530` or `1033` = tunnel gone, cloudflared issues a **new hostname**; a request that hangs with no response = the app's web service is off or the phone slept (enable it and keep the screen awake).

`npm run skill:sync` replaces `scripts/vbook.js` with the upstream copy, so re-apply this Basic-auth patch after every sync.

## Publishing without encryption keys

`tools/encrypt/` reads `VBOOK_V1_SALT`, `VBOOK_V2_*`, and `VBOOK_TOKEN_*` from `.env`; those secrets are not in this repository and come from the vBook admin. Without them, package plain sources (`npm run build:ext -- --plugin <ext-folder>` or `npm run vbook:build`): the app tries to decrypt and silently falls back to plain text, so the extension still works — only source protection is lost. Keep `metadata.encrypt` as `true`; do not invent or hard-code keys.

## Key documentation

- Canonical skill specification: [`.agents/skills/vbook-extensions/SKILL.md`](.agents/skills/vbook-extensions/SKILL.md)
- Official extension API contract: [`docs/extension-api.md`](docs/extension-api.md)
- Verification checklist: [`docs/verify-checklist.md`](docs/verify-checklist.md)
- CLI reference and project partitions: [`docs/CLI_WORKFLOW.md`](docs/CLI_WORKFLOW.md)
- Rhino runtime engineering guide: [`docs/EXTENSION_DEVELOPMENT_GUIDE.md`](docs/EXTENSION_DEVELOPMENT_GUIDE.md)
- Target website decryption cookbook: [`docs/DECRYPTION_PATTERNS.md`](docs/DECRYPTION_PATTERNS.md)
- Extension source protection and ZIP decoding: [`docs/SOURCE_OBFUSCATION_GUIDE.md`](docs/SOURCE_OBFUSCATION_GUIDE.md)
- Contribution and pre-commit policy: [`docs/CONTRIBUTING.md`](docs/CONTRIBUTING.md)
- VS Code Tester companion guide: [`docs/VSCODE_TESTER.md`](docs/VSCODE_TESTER.md) — optional VS Code side panel; its source (`vbook-vscode-tester/`) is not tracked here, so `npm run build:vsix` only works after you add that source
- AI prompt engineering cheatsheet: [`docs/PROMPT_TEMPLATE.md`](docs/PROMPT_TEMPLATE.md)
