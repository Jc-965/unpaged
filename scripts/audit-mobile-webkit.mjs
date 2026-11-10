// Mobile WebKit audit against the dev server (pnpm dev): scrolling, resize, reload restore, toolbar, sheet. Run: node scripts/audit-mobile-webkit.mjs
import { webkit, devices } from '@playwright/test';
const browser = await webkit.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, userAgent: devices['iPhone 14'].userAgent });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/404/.test(m.text())) errors.push('console: ' + m.text().slice(0, 160)); });
const out = { ua: await ctx.newPage().then(async (p) => { const ua = await p.evaluate(() => navigator.userAgent); await p.close(); return ua.slice(0, 80); }) };
await page.goto('http://localhost:5173/');
await page.waitForSelector('input[type=file]', { state: 'attached', timeout: 20000 });
await page.setInputFiles('input[type=file]', 'fixtures/circle-of-inevitability.epub');
await page.waitForSelector('button[aria-label^="Open"]', { timeout: 60000 });
await page.getByRole('button', { name: /Start reading|Continue reading/ }).first().click();
await page.waitForSelector('main.reading-column[data-ready="true"]', { state: 'attached', timeout: 20000 });
await page.waitForTimeout(600);
const metrics = () => page.evaluate(() => { const s = document.querySelector('.reading-scroller'); const main = document.querySelector('main.reading-column'); return { top: Math.round(s.scrollTop), spine: main.dataset.spine, offset: main.dataset.offset, toolbarHidden: document.querySelector('.reader-toolbar').classList.contains('reader-toolbar-hidden'), caret: typeof document.caretRangeFromPoint, mounted: document.querySelectorAll('section.chapter-section > .chapter-body').length }; });
out.atOpen = await metrics();
await page.evaluate(() => {
  const s = document.querySelector('.reading-scroller');
  window.__rec = { against: 0, maxAgainst: 0, blank: 0, frames: 0, running: true };
  let last = s.scrollTop;
  const tick = () => {
    if (!window.__rec.running) return;
    const t = s.scrollTop; window.__rec.frames++;
    if (t < last - 1) { window.__rec.against++; window.__rec.maxAgainst = Math.max(window.__rec.maxAgainst, last - t); }
    last = t;
    const vh = s.clientHeight;
    const inView = Array.from(document.querySelectorAll('section.chapter-section')).filter((x) => { const r = x.getBoundingClientRect(); return r.bottom > 0 && r.top < vh; });
    if (inView.length && inView.every((x) => !x.firstElementChild)) window.__rec.blank++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
for (let k = 0; k < 60; k++) { await page.mouse.wheel(0, 900); await page.waitForTimeout(30); }
await page.waitForTimeout(900);
out.afterForward = await metrics();
// Height-only resize mid-scroll (address bar), then a width change (rotation).
const before = (await metrics()).top;
await page.setViewportSize({ width: 390, height: 760 });
await page.waitForTimeout(600);
out.afterHeightResize = { top: (await metrics()).top, moved: Math.abs((await metrics()).top - before) };
const line = await page.evaluate(() => { const col = document.querySelector('.reading-column').getBoundingClientRect(); for (let y = 17; y < 160; y += 6) { const r = document.caretRangeFromPoint(col.left + col.width / 2, y); if (r && r.startContainer.nodeType === 3 && r.startContainer.parentElement.closest('.chapter-body') && r.startContainer.textContent.trim()) return r.startContainer.textContent.trim().slice(0, 60); } return ''; });
await page.setViewportSize({ width: 844, height: 390 });
await page.waitForTimeout(800);
const lineRotated = await page.evaluate(() => { const col = document.querySelector('.reading-column').getBoundingClientRect(); for (let y = 17; y < 160; y += 6) { const r = document.caretRangeFromPoint(col.left + col.width / 2, y); if (r && r.startContainer.nodeType === 3 && r.startContainer.parentElement.closest('.chapter-body') && r.startContainer.textContent.trim()) return r.startContainer.textContent.trim().slice(0, 60); } return ''; });
out.rotationKeepsLine = line === lineRotated;
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(800);
for (let k = 0; k < 20; k++) { await page.mouse.wheel(0, -900); await page.waitForTimeout(30); }
await page.waitForTimeout(900);
out.rec = await page.evaluate(() => { window.__rec.running = false; const r = window.__rec; return { frames: r.frames, backwardFramesIncludingIntentional: r.against, blank: r.blank }; });
out.afterBackward = await metrics();
// Reload restore.
await page.waitForTimeout(800);
const l1 = await page.evaluate(() => { const col = document.querySelector('.reading-column').getBoundingClientRect(); for (let y = 17; y < 160; y += 6) { const r = document.caretRangeFromPoint(col.left + col.width / 2, y); if (r && r.startContainer.nodeType === 3 && r.startContainer.parentElement.closest('.chapter-body') && r.startContainer.textContent.trim()) return r.startContainer.textContent.trim().slice(0, 60); } return ''; });
await page.reload();
await page.waitForSelector('main.reading-column[data-ready="true"]', { state: 'attached', timeout: 20000 });
await page.waitForTimeout(900);
const l2 = await page.evaluate(() => { const col = document.querySelector('.reading-column').getBoundingClientRect(); for (let y = 17; y < 160; y += 6) { const r = document.caretRangeFromPoint(col.left + col.width / 2, y); if (r && r.startContainer.nodeType === 3 && r.startContainer.parentElement.closest('.chapter-body') && r.startContainer.textContent.trim()) return r.startContainer.textContent.trim().slice(0, 60); } return ''; });
out.reloadKeepsLine = l1 === l2;
// Panels and tap.
await page.mouse.click(195, 500);
await page.waitForTimeout(300);
out.toolbarAfterTap = (await metrics()).toolbarHidden;
await page.getByRole('button', { name: 'Contents' }).click();
await page.waitForTimeout(400);
out.sheetOpen = !!(await page.$('[role="dialog"]'));
await page.mouse.click(195, 40);
await page.waitForTimeout(400);
out.sheetClosedByOutsideTap = !(await page.$('[role="dialog"]'));
await page.screenshot({ path: '/tmp/wk1.png' });
out.errors = errors;
console.log(JSON.stringify(out, null, 1));
await browser.close();
