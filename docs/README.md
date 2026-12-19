# TopRouter documentation

Only `docs/ARCHITECTURE.md`, this index, `docs/images/`, `docs/superpowers/`, `docs/reports/` and `docs/upstream-sync/` are tracked; everything else under `docs/` is git-ignored (see `.gitignore`).

At the repository root:

- `TOPROUTER_CORE.md` — feature contract and upstream-sync rules. Read it before any 9Router sync or code change.
- `TOPROUTER_UPSTREAM_SYNC_v0.6.3_20261219.md` and `..._matrix.tsv` — report and file matrix of the latest 9Router sync (referenced by `TOPROUTER_CORE.md`).

## Contents

| Path | What it holds |
|---|---|
| `ARCHITECTURE.md` | System architecture: request lifecycle, fallback, OAuth, data model, deployment topology |
| `upstream-sync/` | File-level differences between TopRouter and 9Router (`TOPROUTER_VS_9ROUTER_*.md`). One report per sync check; the newest is the current state |
| `reports/opencode-2026-10/` | OpenCode release, audit and fix reports from 2026-10-25 and the implementation plan of that release |
| `reports/performance-2026-12/` | Frontend performance audit of 2026-12-11 (`REPORT.md`); raw logs and scripts stay local in the git-ignored `evidence/` folder |
| `reports/roadmap-2026-10/` | P0–P3 roadmap, implementation and validation reports (trace/timeline, API keys, import/test persistence) from October 2026 |
| `superpowers/` | Design specs and plans for individual changes |
| `images/` | Screenshots used by the documentation |

## Upstream sync routine

1. `git fetch upstream --tags` and compare with the baseline in `TOPROUTER_CORE.md` §5.
2. Port changes per domain in small commits (see `TOPROUTER_CORE.md` §3).
3. Write the diff report to `docs/upstream-sync/`, update the sync report/matrix at the root and the baseline in `TOPROUTER_CORE.md`.
