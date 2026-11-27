# Upstream

- Source: https://github.com/dmmulroy/anti-slop, commit `13909c9` (2026-10-13), copied from `skills/install-anti-slop/assets/anti-slop/` (byte-identical to the source's `src/` without tests).
- Installed: generic plugin `index.ts` and opt-in Effect plugin `effect/index.ts`.
- Previous copy: upstream `b5d2288` with only `oxfmt` reformatting, replaced on 2026-10-18.
- Copied into Stitch from hearth's `tools/oxlint/anti-slop/` (without `effect/`), to run through ESLint in the app checker (`src/checker/index.ts`).
- Local deviations: `shared/dictionary-types.ts` returns `unsafeMembers[0] ?? null`, for Stitch's `noUncheckedIndexedAccess`.
- Dependencies: `oxlint` and `@oxlint/plugins` pinned to `1.88.0`. All 24 upstream RuleTester suites pass on that version.
