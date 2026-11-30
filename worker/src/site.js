// The public Open Pitmaster page, served by the Worker at / (no build step, no tracking, no cookies).
// It reads the published averages (data/aggregates.json in the GitHub repository) in the visitor's browser.
export const SITE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open Pitmaster</title>
<meta name="description" content="How long smoker cooks really take: open, anonymous data shared by Char-Griller Gravity 980 owners.">
<style>
:root{--ground:#f6f4f1;--surface:#fff;--ink:#1f1a16;--ink2:#5b524a;--line:#e6dfd7;--accent:#c2410c;--bar:#f3c9ad;--barin:#c2410c}
@media (prefers-color-scheme:dark){:root{--ground:#14110f;--surface:#1d1916;--ink:#f1ebe5;--ink2:#b5aaa0;--line:#332c26;--accent:#fb8a3c;--bar:#5a3a26;--barin:#fb8a3c}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--ground);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:960px;margin:0 auto;padding:24px 16px 64px}
h1{font-size:clamp(28px,5vw,40px);line-height:1.1;margin:8px 0}h2{font-size:20px;margin:32px 0 8px}
p{color:var(--ink2);margin:6px 0}a{color:var(--accent)}
.eyebrow{text-transform:uppercase;letter-spacing:.08em;font-size:12px;font-weight:700;color:var(--accent)}
.kpis{display:flex;flex-wrap:wrap;gap:12px;margin:18px 0 4px}.kpi{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:12px 16px;flex:1 1 140px}
.kpi b{display:block;font-size:26px}.kpi span{color:var(--ink2);font-size:13px}
.updated{font-size:13px}
.key summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600;color:var(--ink)}.key{font-size:14px;background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:14px 0}
.bar-row,.axis{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,2fr) 11em;gap:10px;align-items:center}
.bar-row{padding:10px 0;border-top:1px solid var(--line)}.card .bar-row:first-child{border-top:0}
.lab{font-size:15px}.lab small{display:block;color:var(--ink2);font-size:13px}
.track{position:relative;height:14px;background:var(--line);border-radius:999px}.rng{position:absolute;top:0;bottom:0;background:var(--bar);border-radius:999px}
.med{position:absolute;top:-3px;bottom:-3px;width:4px;margin-left:-2px;background:var(--barin);border-radius:2px}
.val{font-variant-numeric:tabular-nums;font-weight:600}.val small{display:block;font-weight:400;font-size:13px;color:var(--ink2)}
.axis{padding:0 0 8px}.ticks{display:flex;justify-content:space-between;font-size:12px;color:var(--ink2);font-variant-numeric:tabular-nums}
.card{background:var(--surface);border:1px solid var(--line);border-radius:12px;padding:6px 16px;margin:10px 0}
.tags{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 4px}.tags span{font-size:13px;border:1px solid var(--line);border-radius:999px;padding:1px 8px;color:var(--ink2)}
#filter label{display:block;font-weight:600;margin:16px 0 4px}
select,button{font:inherit;min-height:44px;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--surface);color:var(--ink)}
select{min-width:240px}button{cursor:pointer;margin:0 4px}
.showing{margin:8px 0}
.empty{padding:24px;text-align:center;color:var(--ink2);background:var(--surface);border:1px dashed var(--line);border-radius:12px}
footer{margin-top:40px;font-size:15px;color:var(--ink2)}
.links{list-style:none;margin:0 0 8px;padding:0;display:flex;flex-wrap:wrap;gap:0 24px}
.links a{display:inline-block;min-height:44px;padding:10px 0;line-height:24px}
@media (max-width:560px){.bar-row,.axis{grid-template-columns:1fr auto}.track,.ticks{grid-column:1/-1;order:3}.axis>.pad{display:none}
select{width:100%}.links{flex-direction:column}}
</style></head><body><main>
<p class="eyebrow">Open Pitmaster</p>
<h1>How long smoker cooks really take</h1>
<p>Real cooks on Char-Griller Gravity 980 smokers, shared anonymously by their owners: no names, places, dates or notes,
just rounded numbers and how it turned out. Groups appear once 5 or more cooks are alike.</p>
<div class="kpis" id="kpis"></div>
<p class="updated" id="updated"></p>
<div id="filter" hidden><label for="cut">Cut</label><select id="cut"></select>
<p class="showing" id="showing" hidden><span id="showing-text"></span> <button type="button" id="all">Show all cuts</button></p></div>
<details class="key" id="key" hidden><summary>How to read a row</summary>
<p>The time is the middle cook (median); the bar shows where the middle half of cooks finished, on the hours scale
under each cut. Narrower rows give the meat's weight, the pit temperature and the outside temperature. Stall: how long
the meat sat at its temperature plateau (n/a when fewer than 5 cooks reported one). Wrapped: the share of cooks wrapped
partway. Tags: the share of cooks with feedback who said so. Rows overlap (All cooks includes the narrower rows), so
their cook counts don't add up to the total.</p></details>
<div id="groups"><div class="empty">Loading…</div></div>
<footer>
<ul class="links">
<li><a href="https://github.com/Legal-Copy7045/open-pitmaster/tree/main/data">Browse the data (CC0)</a></li>
<li><a href="https://github.com/Legal-Copy7045/open-pitmaster/blob/main/PRIVACY.md">Privacy</a></li>
<li><a href="https://github.com/Legal-Copy7045/gravity-controller">Share your cooks</a></li>
</ul>
<p>The data is public domain (CC0). Shared cooks are not checked by hand: treat them as a guide.</p>
</footer></main>
<script>
var URL_AGG = "https://raw.githubusercontent.com/Legal-Copy7045/open-pitmaster/main/data/aggregates.json";
var CONTROLLER = "https://github.com/Legal-Copy7045/gravity-controller";
function $(id) { return document.getElementById(id); }
function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return {"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]; }); }
function h(v) { return v == null ? "--" : (Math.round(v * 10) / 10) + " h"; }
function label(g) {
  var parts = [], set = function (v, what) { if (String(v).indexOf("any ") !== 0) parts.push(what ? what + " " + v : v); };
  set(g.weight, ""); set(g.pit, "pit"); set(g.outside, "outside");
  return parts.length ? parts.join(" · ") : "All cooks";
}
function draw(d) {
  var groups = d.groups || [], minN = d.min_n || 5;
  $("kpis").innerHTML =
    '<div class="kpi"><b>' + esc(d.cooks || 0) + '</b><span>cooks shared (all cuts)</span></div>' +
    '<div class="kpi"><b>' + esc(groups.length) + '</b><span>groups of ' + esc(minN) + '+ similar cooks</span></div>';
  $("updated").textContent = d.updated ? "Updated " + d.updated + " (rebuilt nightly)" : "";
  if (!groups.length) {
    $("filter").hidden = true; $("key").hidden = true;
    $("groups").innerHTML = '<div class="empty">No groups yet: each needs ' + esc(minN) + ' similar cooks. Share yours with <a href="' +
      CONTROLLER + '">the smoker controller</a> (sharing is off unless you turn it on).</div>';
    return;
  }
  var cuts = groups.map(function (g) { return g.cut; }).filter(function (c, i, a) { return a.indexOf(c) === i; });
  var sel = $("cut");
  sel.innerHTML = '<option value="">All cuts</option>' + cuts.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join("");
  var m = /^#cut=(.+)$/.exec(location.hash), want = "";
  try { want = m ? decodeURIComponent(m[1]) : ""; } catch (e) { want = ""; }
  sel.value = cuts.indexOf(want) >= 0 ? want : "";
  $("filter").hidden = false; $("key").hidden = false;
  var max = Math.max.apply(null, groups.map(function (g) { return g.total_p75 || g.total_h || 0; })) || 1;
  var top = Math.ceil(max / 4) * 4;
  var axis = '<div class="axis" aria-hidden="true"><div class="pad"></div><div class="ticks"><span>0 h</span><span>' +
    (top / 2) + ' h</span><span>' + top + ' h</span></div><div class="pad"></div></div>';
  function render() {
    var want = sel.value, out = "";
    $("showing").hidden = !want;
    $("showing-text").textContent = want ? "Showing " + want + " only." : "";
    try { history.replaceState(null, "", want ? "#cut=" + encodeURIComponent(want) : location.pathname); } catch (e) { /* file:// or sandboxed */ }
    cuts.forEach(function (cut) {
      if (want && cut !== want) return;
      var rows = groups.filter(function (g) { return g.cut === cut; });
      out += '<h2>' + esc(cut) + '</h2><div class="card">' + rows.map(function (g) {
        var lo = (g.total_p25 || g.total_h) / top * 100, hi = (g.total_p75 || g.total_h) / top * 100, md = g.total_h / top * 100;
        var tags = Object.keys(g.tags || {}).slice(0, 4).map(function (t) { return '<span>' + esc(t) + ' ' + esc(g.tags[t]) + '%</span>'; }).join("");
        var extra = [g.stall_h != null ? "stall " + h(g.stall_h) : "stall n/a", g.wrapped_pct != null ? g.wrapped_pct + "% wrapped" : "",
          g.rating != null ? Number(g.rating).toFixed(1) + "/5 ★" : "", g.n + " cooks"].filter(Boolean).join(" · ");
        var range = g.total_p25 != null && g.total_p75 != null ? "middle half " + h(g.total_p25).replace(" h", "") + "–" + h(g.total_p75) : "";
        return '<div class="bar-row"><div class="lab">' + esc(label(g)) +
          '<small>' + esc(extra) + '</small>' + (tags ? '<div class="tags">' + tags + '</div>' : '') + '</div>' +
          '<div class="track" aria-hidden="true"><div class="rng" style="left:' + lo + '%;width:' + Math.max(1, hi - lo) + '%"></div>' +
          '<div class="med" style="left:' + md + '%"></div></div><div class="val">' + h(g.total_h) +
          (range ? '<small>' + esc(range) + '</small>' : '') + '</div></div>';
      }).join("") + axis + '</div>';
    });
    $("groups").innerHTML = out;
  }
  sel.onchange = render;
  $("all").onclick = function () { sel.value = ""; render(); };
  render();
}
function failed() {
  $("filter").hidden = true; $("key").hidden = true;
  $("groups").innerHTML = '<div class="empty"><p>The averages didn\\'t load (your connection, or the data host).</p>' +
    '<p><button type="button" id="retry">Try again</button></p><p>Or open <a href="' + URL_AGG + '">the raw data file (JSON)</a>.</p></div>';
  $("retry").onclick = load;
}
function load() {
  $("groups").innerHTML = '<div class="empty">Loading…</div>';
  fetch(URL_AGG, {cache: "no-store"}).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(draw).catch(failed);
}
load();
</script></body></html>`;
