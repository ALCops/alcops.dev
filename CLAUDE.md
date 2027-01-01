# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project overview

Documentation site for [ALCops](https://alcops.dev), a collection of code analyzers for the AL programming language (Microsoft Dynamics 365 Business Central). Built with Hugo (minimum 0.173.1; CI pins its version in `.github/workflows/build.yaml`) and the Docsy theme. Hugo no longer has an extended edition: SCSS is compiled by Dart Sass, which must be on `PATH` as `sass` (see README.md). Deployed to GitHub Pages via `.github/workflows/hugo.yaml` on push to `main`.

## Commands

```bash
npm install          # Install PostCSS and Dart Sass dependencies (required once)
                     # Then put the absolute path of node_modules/sass-embedded-<platform>/dart-sass on PATH (see README.md)
hugo server          # Local dev server at http://localhost:1313
hugo --minify        # Production build to public/
npm run check:search # Run after a production build; every rule ID must rank its own page first
```

CI runs htmltest and markdownlint-cli2 via `.github/workflows/build.yaml`. There are no unit tests. The search check runs weekly via `.github/workflows/search-check.yaml`, which opens an issue on failure; run it locally after a production build. Verify content changes by running `hugo server` (or `hugo --minify` for a build check). On WSL with Hugo installed on the Windows side (WinGet), the binary is `hugo.exe`. It cannot run the Linux Dart Sass that `npm install` fetches inside WSL: for a checkout on a Windows drive, run `npm install` on the Windows side and add the absolute path of `node_modules/sass-embedded-win32-x64/dart-sass` to the Windows `PATH`.

## Architecture

- **Hugo module setup**: Docsy is imported as a Go module (`go.mod`), not a git submodule. Hugo resolves it automatically.
- **Lowercase links**: `layouts/_default/_markup/render-link.html` lowercases all internal link URLs. Cross-references to content pages must use lowercase paths, e.g. `[PC0034](pc0034/)`.
- **Auto-rendered rule properties**: `layouts/partials/rule-properties.html` renders the properties strip at the top of each rule page from front matter `[params]`. Never add a properties table or list manually in the body.
- **Offline search overrides**: `assets/json/offline-search-index.json` and `assets/js/offline-search.js` are copies of the Docsy v0.19.0 files with one marked edit each, which indexes `id` from `[params]`. `scripts/check-search-ids.js` mirrors the override's field list and query, and the `lunr` pin in `package.json` mirrors the version in Docsy's `head.html`. All four move together: when Docsy is upgraded, re-sync them and re-run `npm run check:search`. The script also fails when the Docsy version in either override's header differs from `go.mod`, or when the Lunr version the built site loads differs from the `lunr` pin.
- **Sibling analyzer repo**: the C# analyzer source lives in [ALCops/Analyzers](https://github.com/ALCops/Analyzers), expected at `../Analyzers` next to this repo. It is the source of truth for all rule metadata (severity, category, code fix, obsolete handling) and its test fixtures (`src/ALCops.<Cop>.Test/Rules/<RuleName>/`) show exactly when each rule triggers.

## Content

All documentation lives under `content/docs/`: one page per analyzer rule in `content/docs/analyzers/<AnalyzerName>/`, guides in `content/docs/getting-started/`. Authoring conventions for rule pages (front matter schema, body structure, writing style, index tables) are defined in the imported rules file below and apply to every change under `content/docs/analyzers/`.

@.claude/rules/rule-pages.md

## Skills

- `/new-rule <rule-id>` — draft a complete rule page, deriving metadata from the analyzer C# source and examples from its test fixtures; updates the analyzer's `_index.md` and verifies the Hugo build.
- `/review-rule [rule-id|path] [--fix]` — review one page (or all uncommitted rule pages when no target is given) against the conventions; reports findings and fixes only on request.
