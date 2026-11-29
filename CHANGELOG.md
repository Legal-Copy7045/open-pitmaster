# Changelog

Newest first ([Keep a Changelog](https://keepachangelog.com/)); `VERSION` holds the current version and a merged
version bump is the release (tag `v<VERSION>` and a GitHub Release).

## [1.0.2] - 2026-11-29

### Changed
- The nightly data build checks out and pushes with the repository's deploy key (secret `NIGHTLY_DEPLOY_KEY`) when it
  exists, so it can still publish `data/` once the "main" ruleset requires pull requests and `ci-result`; without the
  secret it uses the Actions token as before.
- Project standard 1.4.0: shared workflows pinned at v1.4.0 (gitleaks image pinned by digest, its allowlist read from
  `main`), regression kit 1.4.0 with `full-check-due`, and `material_paths` in `regression/profile.yaml`.

## [1.0.1] - 2026-11-29

### Security
- Dependabot updates now merge only after this project's CI has finished and `ci-result` passed on that exact commit
  (project standard 1.3.0). The previous auto-merge asked GitHub to merge "when ready", which merges at once while
  branch protection doesn't yet require `ci-result`. No Dependabot update had been merged here.

### Fixed
- The "Cut" filter on the public page is now at least 44 px tall, so it is easy to tap on a phone (walkthrough
  WALK-0020, WALK-0025).

### Changed
- Project standard 1.3.0; `regression/standard.py` from regression kit 1.2.0 (a run logged twice on the same day for
  the same commit now keeps one row). Version 1.0.0 was merged but never tagged; this release includes it.

## [1.0.0] - 2026-11-27

The first numbered release: the receiving Worker, the record format, the nightly data build and the public averages
page as they stand, now under the owner's project standard.

### Added
- One CI workflow (`ci.yml`, replacing `tests.yml`): nothing on drafts or working branches; on ready pull requests the
  version, privacy and secret checks and the worker and build tests, plus the page in a browser when the page or the
  format changed; on `main` only the private-terms check and the release; a full run every Sunday. `ci-result` is the
  one required check.
- Releases: `VERSION`, this changelog, tag `v<VERSION>` and a GitHub Release from the release path; the Worker is
  deployed by hand from the release tag (README).
- Weekly CodeQL, weekly grouped Dependabot updates (GitHub Actions, `worker/`) that merge themselves when CI passes,
  `.github/upstreams.yaml` (wrangler, the Workers compatibility date, Playwright).
- `regression/`: ci, unit, page (the averages page from a made-up `aggregates.json`, desktop and phone), live
  (read-only), manual, and a one-role walkthrough of the public page; `claims.yaml` from PRIVACY.md.
- `CLAUDE.md`: how to run and test the project, and the public-repository rules.

### Changed
- `worker/package.json` carries the version.
