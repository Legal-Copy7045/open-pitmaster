# Open Pitmaster data

Shared smoker cooks: 0 so far. Every record is anonymous and was shared by choice (see ../PRIVACY.md).

- `cooks.jsonl` / `cooks.csv`: every shared cook (format: ../format/README.md).
- `aggregates.json`: typical times and how cooks turned out, by cut, weight, pit and outside temperature (groups
  with at least 5 cooks; each figure from at least 5 cooks that have it).
- `held_back.json`: ids of look-alike cooks the nightly per-group limit left out; they stay out.

Rebuilt nightly by ../.github/workflows/nightly.yml. Licence: CC0 1.0 (public domain); see LICENSE.
