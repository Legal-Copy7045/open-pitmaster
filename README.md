# Open Pitmaster

An open, anonymous dataset of real smoker cooks, and the small service that collects them, so that everyone's cook
predictions and AI advice can learn from more than their own grill.

- **Opt-in only.** Nothing is shared unless the owner turns sharing on, and they can remove everything they've shared
  from the service and the current dataset (copies already published stay in the repository's history: PRIVACY.md).
- **Anonymous.** Only rounded numbers and "how was it?" tags: cut, weight, pit, stall, total time, outside temperature
  band, season, rating. Never dates, times, places, notes, photos or names, and nothing that links two cooks.
  Details: [PRIVACY.md](PRIVACY.md).
- **Open.** The data is CC0 (public domain): [`data/`](data/). The code is MIT.

The first client is the [Smoker controller for the Char-Griller Gravity 980](https://github.com/Legal-Copy7045/gravity-controller)
(Setup → Share cooks).

## The page

https://api.open-pitmaster.workers.dev/ in a browser shows the shared averages by cut, weight, pit and weather
(worker/src/site.js; it reads data/aggregates.json from this repository in your browser: no tracking, no cookies).

## What's here

| Path | What |
|---|---|
| [`data/`](data/) | `cooks.jsonl` / `cooks.csv` (every shared cook) and `aggregates.json` (typical times and outcomes per group of 5+ cooks), rebuilt nightly |
| [`format/`](format/) | The record format, with examples every part is tested against |
| [`worker/`](worker/) | The receiving service (a Cloudflare Worker at `https://api.open-pitmaster.workers.dev`) |
| [`build/`](build/) | The nightly build: adds released cooks, removes deleted ones, rebuilds the averages |

## The service

| Route | |
|---|---|
| `POST /v1/cooks` | `{record, key_hash}`: one cook (format below), plus the SHA-256 of a random deletion key the sender keeps. `"test": true` checks the path and stores nothing. |
| `DELETE /v1/cooks/<id>` | Header `X-Delete-Key`: removes that cook (and, at the next build, from the dataset). |
| `GET /v1/released` | A snapshot taken once per UTC day: the stored cooks (shuffled) and the ids deleted by their owners. New cooks appear only the next day, so it never shows when a cook arrived; a deleted cook leaves it at once. |

It refuses any record that isn't the format (numbers are stored exactly on their steps), and stores nothing about the
sender (no IP address, no time received: expiries are whole days, request logging off). One network (IPv4 /24 or
IPv6 /48) can store at most 20 cooks a day and the whole service 150, so no single sender can lock others out (the
per-network counts are kept for the day under a keyed hash, never the network itself: PRIVACY.md).

## Running it

- Tests: `cd worker && node --test test/*.test.js`, and `python3 -m pytest build`.
- Tests: also `node --test regression/page/page.test.mjs` (the page in a browser) and `python3 regression/run.py check`.

## Releases and deployment

`VERSION` and [`CHANGELOG.md`](CHANGELOG.md) change with every merge to `main`; a merged version bump is the release.
CI tags `v<VERSION>`, publishes the GitHub Release, then deploys the Worker to Cloudflare from that tag (the `deploy`
job; only a tagged version is ever deployed). To deploy the current release again: Actions → CI → Run workflow on
`main` with **deploy** ticked.

The deploy job uses the GitHub environment **`deploy`** (Settings → Environments; deployment branches: `main` only):

| Kind | Name | Value |
|---|---|---|
| Secret | `CLOUDFLARE_API_TOKEN` | A Cloudflare API token from the "Edit Cloudflare Workers" template, limited to this account |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | The Cloudflare account id (dashboard → Workers & Pages, right-hand side) |
| Secret | `COOKS_KV_ID` | The id of the KV namespace bound as `COOKS` (dashboard → Storage → KV) |

The ids stay out of the repository and out of the public logs (as secrets, they're masked): `worker/wrangler.toml`
keeps the placeholder and the job fills it in. Keep
`[observability] enabled = false`. By hand (only if CI can't): check out the tag, put the KV id in a local copy of
`wrangler.toml`, `cd worker && npx wrangler@<version in .github/upstreams.yaml> deploy`.
The nightly data build (`.github/workflows/nightly.yml`) publishes `data/` every day and needs no release.
