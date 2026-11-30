// The public page (worker/src/site.js) in a browser, desktop and phone, from a made-up aggregates.json.
// node --test regression/page/page.test.mjs   (the regression's `page` stage, and CI's page job)
import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { chromium, open, layout, FIXTURE, EMPTY, VIEWPORTS, AGG } from "./lib.mjs";

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

const CUTS = [...new Set(FIXTURE.groups.map(g => g.cut))];

for (const vp of Object.keys(VIEWPORTS)) {
  test(`${vp}: the averages from aggregates.json`, async () => {
    const page = await open(browser, vp);
    assert.deepEqual(await page.locator("#kpis .kpi b").allTextContents(), [String(FIXTURE.cooks), String(FIXTURE.groups.length)]);
    assert.match(await page.locator("#updated").innerText(), new RegExp("Updated " + FIXTURE.updated));
    assert.deepEqual(await page.locator("#groups h2").allTextContents(), CUTS);
    assert.equal(await page.locator("#groups .bar-row").count(), FIXTURE.groups.length);
    const text = await page.locator("#groups").innerText();
    assert.match(text, /11\.2 h/);
    assert.match(text, /middle half 9\.8–12\.9 h/, "the band is given in hours");
    assert.match(text, /All cooks/, "the widest row is named, not 'any weight, any pit, any weather'");
    assert.doesNotMatch(text, /any weight/);
    assert.match(text, /4\.0\/5 ★/, "ratings always have one decimal and their scale");
    assert.match(text, /8-10 lb · pit 225-249 °F · outside 40-59 °F/, "narrower rows say what each range is");
    assert.match(text, /stall n\/a/);
    assert.equal(await page.locator("#groups .axis").count(), CUTS.length, "an hours scale under each cut");
    assert.equal(await page.locator("#key").isVisible(), true, "how to read the bars, above them");
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });

  test(`${vp}: the cut filter shows one cut, says so, and can be reset`, async () => {
    const page = await open(browser, vp);
    await page.selectOption("#cut", "Brisket");
    assert.deepEqual(await page.locator("#groups h2").allTextContents(), ["Brisket"]);
    assert.match(await page.locator("#showing").innerText(), /Showing Brisket only/);
    assert.match(page.url(), /#cut=Brisket$/);
    await page.click("#all");
    assert.equal(await page.locator("#groups h2").count(), CUTS.length);
    assert.equal(await page.locator("#showing").isVisible(), false);
    await page.context().close();
  });

  test(`${vp}: fits the screen`, async () => {
    const page = await open(browser, vp);
    const l = await layout(page);
    assert.equal(l.sideways, false, "sideways scroll");
    assert.deepEqual(l.wide, []);
    await page.context().close();
  });

  test(`${vp}: no groups yet`, async () => {
    const page = await open(browser, vp, EMPTY);
    assert.match(await page.locator("#groups").innerText(), /No groups yet: each needs 5 similar cooks/);
    assert.equal(await page.locator("#groups a").getAttribute("href"), "https://github.com/Legal-Copy7045/gravity-controller");
    assert.equal(await page.locator("#filter").isVisible(), false);
    await page.context().close();
  });

  test(`${vp}: the data file can't be loaded, and Try again works`, async () => {
    const page = await open(browser, vp, null);
    assert.match(await page.locator("#groups").innerText(), /The averages didn't load/);
    await page.route(AGG, r => r.fulfill({ contentType: "application/json", body: JSON.stringify(FIXTURE) }));
    await page.click("#retry");
    await page.waitForSelector("#groups h2");
    assert.deepEqual(await page.locator("#groups h2").allTextContents(), CUTS);
    await page.context().close();
  });
}

test("a link to one cut opens with that cut chosen", async () => {
  const page = await open(browser, "desktop", undefined, "#cut=Ribs");
  assert.deepEqual(await page.locator("#groups h2").allTextContents(), ["Ribs"]);
  assert.equal(await page.locator("#cut").inputValue(), "Ribs");
  await page.context().close();
});

test("a broken link (#cut=%E0) still shows the averages", async () => {
  const page = await open(browser, "desktop", undefined, "#cut=%E0");
  assert.deepEqual(await page.locator("#groups h2").allTextContents(), CUTS);
  await page.context().close();
});

test("every bar uses the same scale and lines up across cuts", async () => {
  const page = await open(browser, "desktop");
  const boxes = await page.locator("#groups .track").evaluateAll(ts => ts.map(t => { const r = t.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; }));
  assert.equal(new Set(boxes.map(b => b.join())).size, 1, JSON.stringify(boxes));
  await page.context().close();
});

test("data from the file is shown as text, never as markup", async () => {
  const evil = { ...FIXTURE, groups: [{ ...FIXTURE.groups[0], cut: '<img src=x onerror="window.pwned=1">' }] };
  const page = await open(browser, "desktop", evil);
  assert.equal(await page.evaluate(() => window.pwned), undefined);
  assert.equal(await page.locator("#groups img").count(), 0);
  await page.context().close();
});

test("the page loads nothing but itself and the data file, and sets no cookies", async () => {
  const page = await open(browser, "desktop");
  const requests = [];
  page.on("request", r => requests.push(r.url()));
  await page.reload();
  await page.waitForSelector("#groups h2");
  assert.deepEqual(requests.map(u => new URL(u).host).sort(), ["pitmaster.example", "raw.githubusercontent.com"]);
  assert.deepEqual(await page.context().cookies(), []);
  await page.context().close();
});
