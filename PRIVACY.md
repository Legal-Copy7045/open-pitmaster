# Privacy

Open Pitmaster collects **anonymous summaries of finished cooks** from people who **chose** to share them. This page
is the full list of what is and isn't collected; the receiving service ([`worker/`](worker/src/index.js)) refuses
anything that doesn't match it exactly.

## What a shared cook contains

| Field | Example | How it's kept non-identifying |
|---|---|---|
| `cut` | Pork shoulder | One of: Pork shoulder, Brisket, Ribs, Beef roast, Poultry, Sausage, Fish, Auto |
| `weight_lb` | 8.5 | Rounded to ½ lb; 25 lb and over shown as 25 |
| `pit_f`, `target_f` | 250, 203 | Pit to 5 °F, the probe target to 1 °F |
| `stall_h`, `total_h` | 3.1, 11.6 | Hours, to 0.1 h: durations, never clock times |
| `wrapped` | true | Yes / no / unknown |
| `outside_f` | 35 | A 5 °F band (35 means 35-40 °F); below -10 °F shown as -10 |
| `season` | autumn | Instead of a date (southern hemisphere handled) |
| `rating` | 4 | 1-5 stars, if given |
| `tags` | juicy, great bark | "How was it?": only from a fixed list of cooking outcomes (format/README.md) |
| `grill`, `release`, `v` | gravity980, 0.2.26, 1 | Grill model, software release, format version |
| `id` | 32 random hex digits | New for every cook: it links to nothing, not even the same person's other cooks |

**Never collected:**
- dates or times;
- location (address, weather station, IP address);
- notes, photos or scanned labels;
- names (people, probes or devices);
- device, Bluetooth or Wi-Fi identifiers;
- anything that links two cooks together.

## How a cook travels

1. The owner shares a cook. The Smoker integration shows the exact record first, and asks for each cook unless
   automatic sharing is on.
2. The service checks it against the format, then stores the record, with every number on its step (a value a
   hair off a step is stored as the step itself, so no extra digits are kept). Nothing about the sender is stored or
   logged, and not the time it arrived: the record is kept until 30 days after the end of that day. One network (an
   IPv4 /24 or IPv6 /48) can store at most 20 cooks a day. To count that, the service keeps one number per network
   for the current day, filed under a keyed hash of the network made with a random key for that day; the network
   itself is never stored, and the key and all the counts are deleted at midnight UTC (a timer set with each count). (While that day lasts,
   someone with access to the service's storage could work an IPv4 network out from its hash; they could not see
   which cooks it sent.) Cloudflare's network necessarily sees the connection, as any host would.
3. A nightly job adds the day's cooks to [`data/`](data/) in one shuffled batch and rebuilds the averages. A record
   carries no time, and the batch only shows that a cook was shared sometime that day. Averages are only published
   for groups of at least 5 cooks, and each figure in a group (stall, rating, wrapped, tags) only when at least 5 of
   its cooks gave it (with 10 or more, the fastest and slowest 10% are left out, so a few odd cooks can't move the
   average). At most 5 new look-alike cooks join a group each night; the rest of such a burst are left out for good (if a
   real cook happens to arrive in that same group on that night, it may be left out with them).

## Removing shared cooks

Each cook is sent with the hash of a random deletion key that stays on the owner's Home Assistant. *Remove my shared
cooks* sends the keys. The cooks are deleted from the service immediately (also from that day's snapshot) and from
the current `data/` within two days (the nightly build reads a snapshot taken once a UTC day). A deleted cook can
never be uploaded again. Only the holder of the key can delete a cook, and the key isn't linked to a person.

What deletion can't undo: `data/` is published in this public repository, so a cook that was already published stays
in the repository's earlier versions (its history), and in any copies people downloaded before. The data is public
domain (CC0), so those copies can't be recalled. A cook deleted before its first nightly build is never published.

## Licence

The data is dedicated to the public domain (CC0 1.0): anyone may use it for anything.
