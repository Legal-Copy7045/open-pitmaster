"""The nightly build (build/build.py): same format rules as the Worker, averages only for groups with enough cooks,
deletions honoured. Run: python3 -m pytest build (or python3 -m unittest is not needed: plain pytest functions)."""

import importlib.util
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("build", ROOT / "build/build.py")
cb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cb)
EX = json.loads((ROOT / "format/examples.json").read_text())


def test_same_rules_as_the_worker():
    for r in EX["valid"]:
        assert cb.validate(r) is None
    for change, why in EX["invalid"]:
        assert why in (cb.validate({**EX["valid"][0], **change}) or "")


def _rec(i, **kw):
    r = dict(EX["valid"][0], id=f"{i:032x}", total_h=round(10 + i * 0.3, 1))
    r.update(kw)
    return r


def test_build(tmp_path):
    data = tmp_path / "data"
    incoming = {"records": [_rec(i) for i in range(5)] + [_rec(9, cut="Ribs", total_h=5.5),
                                                         {**_rec(10), "note": "free text"}], "deleted": []}
    random.shuffle(incoming["records"])
    src = tmp_path / "released.json"
    src.write_text(json.dumps(incoming))
    assert cb.main(["x", str(data), "--released", str(src)]) == 0
    lines = (data / "cooks.jsonl").read_text().splitlines()
    assert len(lines) == 6  # the record with a note was refused
    assert [json.loads(l)["id"] for l in lines] == sorted(json.loads(l)["id"] for l in lines)
    agg = json.loads((data / "aggregates.json").read_text())
    assert agg["cooks"] == 6
    # Pork shoulder (5 cooks, MIN_N) is published; Ribs (1 cook) isn't.
    assert {g["cut"] for g in agg["groups"]} == {"Pork shoulder"}
    top = agg["groups"][0]
    assert top["weight"] == "8-10 lb" and top["pit"] == "225-255°F" and top["outside"] == "30-50°F" and top["n"] == 5
    assert top["total_h"] == 10.6 and top["wrapped_pct"] == 100
    assert top["tags"] == {"juicy": 100, "tender": 100, "great bark": 100} and top["with_feedback"] == 5
    assert "CC0" in (data / "LICENSE").read_text()
    # Running again adds nothing new; a deletion removes that cook.
    src.write_text(json.dumps({"records": incoming["records"], "deleted": [f"{0:032x}"]}))
    cb.main(["x", str(data), "--released", str(src)])
    assert len((data / "cooks.jsonl").read_text().splitlines()) == 5
    # Down to 4 Pork shoulder cooks: under MIN_N, so nothing is published.
    assert cb.MIN_N == 5
    assert json.loads((data / "aggregates.json").read_text())["groups"] == []


def test_a_burst_of_look_alike_cooks_is_capped(tmp_path):
    """Someone uploading many identical cooks to steer an average gets at most MAX_NEW_PER_GROUP into one batch."""
    data, src = tmp_path / "data", tmp_path / "released.json"
    src.write_text(json.dumps({"records": [_rec(i, total_h=4.0, stall_h=1.0) for i in range(50)], "deleted": []}))
    assert cb.main(["x", str(data), "--released", str(src)]) == 0
    assert len((data / "cooks.jsonl").read_text().splitlines()) == cb.MAX_NEW_PER_GROUP


def test_extremes_are_trimmed_in_big_groups():
    """With 10+ cooks the top and bottom 10% are left out, so a couple of made-up extremes can't move the figures."""
    real = [_rec(i, total_h=10.0 + (i % 3) * 0.5, rating=4) for i in range(18)]
    fake = [_rec(100, total_h=36.0, rating=1), _rec(101, total_h=36.0, rating=1)]
    g = next(g for g in cb.aggregate(real + fake)["groups"] if g["weight"] == "any weight")
    assert g["n"] == 20
    assert g["total_p75"] <= 11.0 and g["rating"] == 4.0
    # Small groups use every cook.
    assert cb.trimmed([3, 1, 2]) == [1, 2, 3]
    assert cb.trimmed(list(range(10))) == list(range(1, 9))


def test_held_back_cooks_stay_out(tmp_path):
    """A burst over the per-group limit is dropped for good, not added a few more each night."""
    data, src = tmp_path / "data", tmp_path / "released.json"
    src.write_text(json.dumps({"records": [_rec(i, total_h=4.0, stall_h=1.0) for i in range(20)], "deleted": []}))
    for _ in range(4):
        assert cb.main(["x", str(data), "--released", str(src)]) == 0
    assert len((data / "cooks.jsonl").read_text().splitlines()) == cb.MAX_NEW_PER_GROUP
    assert len(json.loads((data / "held_back.json").read_text())) == 20 - cb.MAX_NEW_PER_GROUP
    # A night whose snapshot leaves them out doesn't free them: they stay out when offered again.
    burst = src.read_text()
    src.write_text(json.dumps({"records": [], "deleted": []}))
    cb.main(["x", str(data), "--released", str(src)])
    src.write_text(burst)
    cb.main(["x", str(data), "--released", str(src)])
    assert len((data / "cooks.jsonl").read_text().splitlines()) == cb.MAX_NEW_PER_GROUP
    # Ids are forgotten only after HELD_DAYS, when the Worker no longer has the cooks.
    held = json.loads((data / "held_back.json").read_text())
    (data / "held_back.json").write_text(json.dumps({i: "2000-01-01" for i in held}))
    src.write_text(json.dumps({"records": [], "deleted": []}))
    cb.main(["x", str(data), "--released", str(src)])
    assert json.loads((data / "held_back.json").read_text()) == {}


def test_each_cook_counts_once_per_group():
    """A cook with no weather (or no weight and pit) recorded must not count twice in the same group."""
    rs = [_rec(i, outside_f=None) for i in range(3)]
    assert cb.aggregate(rs)["groups"] == []  # 3 real cooks: under MIN_N
    rs = [_rec(i, weight_lb=None, pit_f=None, outside_f=None) for i in range(5)]
    groups = cb.aggregate(rs)["groups"]
    assert [g["n"] for g in groups] == [5]


def test_each_figure_needs_min_n_cooks():
    """A group of 5+ doesn't publish a figure only one or two of its cooks gave."""
    rs = [_rec(i, stall_h=None, rating=None, wrapped=None, tags=[]) for i in range(4)] + [_rec(9, stall_h=4.2, rating=2, wrapped=False, tags=["dry"])]
    g = next(g for g in cb.aggregate(rs)["groups"] if g["weight"] == "any weight")
    assert g["n"] == 5 and g["total_h"] is not None
    assert g["stall_h"] is None and g["rating"] is None and g["wrapped_pct"] is None and g["tags"] == {}


def test_numbers_are_published_on_their_steps(tmp_path):
    """Floating-point noise is rounded to the step; nothing like 8.5000004 is ever published."""
    data, src = tmp_path / "data", tmp_path / "released.json"
    sneaky = _rec(1, weight_lb=8.5000004, stall_h=3.1000004, pit_f=250.0000009, outside_f=35.0000009)
    src.write_text(json.dumps({"records": [sneaky], "deleted": []}))
    cb.main(["x", str(data), "--released", str(src)])
    out = json.loads((data / "cooks.jsonl").read_text())
    assert (out["weight_lb"], out["stall_h"], out["pit_f"], out["outside_f"]) == (8.5, 3.1, 250, 35)
    assert '"pit_f":250,' in (data / "cooks.jsonl").read_text()
    # The format version must really be the integer 1, as the Worker checks.
    assert cb.validate({**EX["valid"][0], "v": True}) is not None
    assert cb.validate({**EX["valid"][0], "v": 1.0}) is not None
