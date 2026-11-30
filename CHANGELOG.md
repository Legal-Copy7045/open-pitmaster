# Changelog

Newest first ([Keep a Changelog](https://keepachangelog.com/)); `VERSION` holds the current version and a merged
version bump is the release (tag `v<VERSION>` and a GitHub Release).

## [1.1.1] - 2026-11-30

### Changed
- The Worker is deployed to Cloudflare by CI right after each release, from the release tag (the `deploy` job, using
  the `deploy` environment that only `main` can use). It can be deployed again from the Actions tab (Run workflow,
  deploy). No computer of the owner's is needed. README "Releases and deployment" lists what the environment holds.

## [1.1.0] - 2026-11-30

Fixes from the full check of 1.0.2 (regression and walkthrough, 2026-11-30).

### Security
- One network (an IPv4 /24 or IPv6 /48) can store at most 20 cooks a day, so a single sender can no longer use up
  the service's daily cap of 150 and lock everyone else out. The count is kept for the day under a keyed hash with a
  random key for that day (never the network itself); key and counts are deleted at midnight UTC by a timer. PRIVACY.md says so.
- Numbers are stored and published exactly on their steps: a value a hair off a step (which could carry hidden
  digits) is snapped to the step, in the Worker and in the nightly build.
- Nothing stored records the time a cook arrived: a cook's storage expiry is rounded to the end of its UTC day.
- A deleted cook leaves that day's snapshot at once (it could otherwise still be built into `data/`), and its id can
  never be uploaded again (the deleted marker no longer expires). The day's deletions are kept in the Durable Object,
  which handles one request at a time, so deletions at the same moment can't undo each other.
- The snapshot is taken once per UTC day; if it can't be saved, the service refuses rather than serving a live list.
- The nightly build runs with no credentials in its checkout; the deploy key (or token) is used only for the final
  push. The job has a 10-minute limit. pytest is pinned in CI.
- The private-terms check is handed only its own secret, not every repository secret (the deploy key included).

### Fixed
- A cook with no outside temperature (or no weight and pit) was counted two or three times in the same group, so a
  group could be published with fewer than 5 real cooks.
- Each figure in a group (stall, rating, wrapped, tags) is published only when at least 5 of its cooks gave it.
- A burst of look-alike cooks over the nightly per-group limit is now left out for good (`data/held_back.json`,
  remembered for 40 days), instead of being added a few more each night.
- A malformed `#cut=` link no longer makes the page say the data didn't load.
- The nightly build checks the format version as strictly as the Worker (`v` must be the integer 1).

### Changed
- The averages page: an hours scale under each cut and the middle half of cooks given in hours, a short key to
  stall, wrapped and the tags above the bars, "All cooks" instead of "any weight, any pit, any weather", ratings
  with one decimal and their scale, narrower rows that say which range is weight, pit and outside temperature, the key
  folded under "How to read a row", bars aligned across cuts, larger detail text, "Updated" as a caption, a "Showing Brisket only"
  line with a reset, the chosen cut kept in the link, a Try again button when the data doesn't load, a link to the
  smoker controller in the empty state, and clearer footer links stacked on a phone.
- PRIVACY.md: deletion removes a cook from the service and the current dataset within two days; copies already
  published stay in the repository's history. README and the format notes match.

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
