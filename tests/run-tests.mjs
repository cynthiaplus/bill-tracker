// Bill Tracker end-to-end tests. Run: node tests/run-tests.mjs
// Uses headless Chrome/Edge with a throwaway profile in the temp folder.
import fs from 'node:fs';
import path from 'node:path';
import { Browser, APP_URL, tempDir, makePng } from './cdp.mjs';

const results = [];
let page, browser;
const PORT = 9300 + Math.floor(Math.random() * 500);
const profile = tempDir('profile');
const work = tempDir('work');
const downloads = path.join(work, 'downloads');
fs.mkdirSync(downloads);

function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (detail ? '  -> ' + detail : ''));
}
async function test(name, fn) {
  try { await fn(); } catch (e) { check(name, false, e.message); }
}
const q = s => JSON.stringify(s);

// ---------- test pictures ----------
const smallPng = path.join(work, 'bill-small.png');
fs.writeFileSync(smallPng, makePng(240, 160, (x, y) => ((x >> 4) + (y >> 4)) % 2 ? [255, 255, 255] : [20, 20, 20]));
const bigPng = path.join(work, 'bill-big.png');
fs.writeFileSync(bigPng, makePng(3000, 2000, (x, y) => (y % 40 < 3 ? [0, 0, 0] : [250, 248, 240])));
const fakeJpg = path.join(work, 'not-a-picture.jpg');
fs.writeFileSync(fakeJpg, 'this is just text pretending to be a jpg');
const pdfFile = path.join(work, 'bill.pdf');
fs.writeFileSync(pdfFile, '%PDF-1.4 fake');

// ---------- UI helpers ----------
async function openAdd() {
  await page.eval(`document.querySelector('[data-action="add"]').click()`);
  await page.waitFor(`!!document.querySelector('#itemForm')`);
}
async function fillForm(o) {
  await page.eval(`return (() => {
    const f = document.querySelector('#itemForm'); const o = ${q(o)};
    if (o.kind) { const k = f.parentElement.querySelector('[data-k="' + o.kind + '"]'); if (k) k.click(); }
    const set = (n, v) => { if (v === undefined) return; f[n].value = v; f[n].dispatchEvent(new Event('input', {bubbles:true})); f[n].dispatchEvent(new Event('change', {bubbles:true})); };
    set('name', o.name); set('amount', o.amount); set('date', o.date); set('recur', o.recur);
    if (o.type) f.parentElement.querySelector('[data-t="' + o.type + '"]').click();
    set('category', o.category); set('customCategory', o.custom);
    return true; })()`);
  for (const file of o.files || []) {
    const before = await page.eval(`document.querySelectorAll('#thumbs .thumb-item:not(.busy)').length`);
    await page.setFiles('#photoPick', [file]);
    await page.waitFor(`document.querySelectorAll('#thumbs .thumb-item:not(.busy)').length > ${before} && !document.querySelector('#thumbs .busy')`, 15000);
  }
}
async function submitForm() {
  await page.eval(`document.querySelector('#fSave').click()`);
  await page.waitFor(`!document.querySelector('#itemForm')`, 8000);
}
async function addItem(o) { await openAdd(); await fillForm(o); await submitForm(); }
async function goPage(p) { await page.eval(`location.hash = '#${p}'`); await page.waitFor(`document.querySelector('#pageTitle').textContent.length > 0 && location.hash === '#${p}'`); await new Promise(r => setTimeout(r, 80)); }
async function setView(v) { await page.eval(`document.querySelector('[data-view="${v}"]').click()`); }
async function confirmOk() { await page.waitFor(`!!document.querySelector('[data-ok]')`); await page.eval(`document.querySelector('[data-ok]').click()`); await page.waitFor(`!document.querySelector('[data-ok]')`); }
async function confirmCancel() { await page.waitFor(`!!document.querySelector('[data-ok]')`); await page.eval(`(() => { const b = [...document.querySelectorAll('.modal [data-close]')].pop(); b.click(); })()`); await page.waitFor(`!document.querySelector('[data-ok]')`); }
const lastToast = () => page.eval(`(() => { const t = document.querySelectorAll('#toasts .toast'); return t.length ? t[t.length - 1].textContent : ''; })()`);
const stored = () => page.eval(`JSON.parse(localStorage.getItem('billTracker.v1') || 'null')`);
const photoCount = () => page.eval(`return new Promise(r => { const o = indexedDB.open('billTrackerPhotos'); o.onsuccess = () => { const t = o.result.transaction('photos').objectStore('photos').getAll(); t.onsuccess = () => { r(t.result.map(p => ({ id: p.id, expenseId: p.expenseId, occDate: p.occDate, type: p.type, w: p.w, h: p.h, size: p.blob.size }))); o.result.close(); }; }; })`);
const txt = sel => page.eval(`(document.querySelector(${q(sel)}) || {}).textContent || ''`);
const clearToasts = () => page.eval(`document.querySelectorAll('#toasts .toast').forEach(t => t.remove())`);

async function main() {
  browser = await Browser.launch(profile, PORT);
  await browser.setDownloads(downloads);
  page = await browser.page();
  await page.viewport(1440, 900);
  await page.goto(APP_URL);
  console.log('Browser: ' + browser.version.Browser);

  // ================= CALCULATIONS (pure functions) =================
  const calc = await page.eval(`return (() => {
    const C = window.BillCalc, r = {};
    const inc = (id, amount, date, recur, type) => ({ id, kind: 'income', name: id, amount, date, recur, type: type || 'card' });
    const exp = (id, amount, date, recur, category) => ({ id, kind: 'expense', name: id, amount, date, recur, category: category || 'rent' });
    r.parse = [C.parseMoney('12.50',2), C.parseMoney('12.5',2), C.parseMoney('12',2), C.parseMoney('0.01',2), C.parseMoney('12,50',2), C.parseMoney('1,234.56',2), C.parseMoney('abc',2), C.parseMoney('12.345',2), C.parseMoney('1200',0), C.parseMoney('1.5',0), C.parseMoney('-5',2), C.parseMoney('',2), C.parseMoney('0.1',3), C.parseMoney('1,234',3), C.parseMoney('1,5',3)];
    r.fmt = [C.formatMinor(123456,2), C.formatMinor(-5,2), C.formatMinor(1000,0), C.formatMinor(1234,3), C.formatMinor(0,2)];
    r.leap = [C.isLeap(2024), C.isLeap(1900), C.isLeap(2000), C.isLeap(2026), C.daysInMonth(2024,2), C.daysInMonth(2026,2), C.daysInMonth(2026,4)];
    r.monthEnd = C.occurrences(exp('m', 1, '2024-01-31', 'monthly'), '2024-01-01', '2024-05-31');
    r.monthEnd2025 = C.occurrences(exp('m', 1, '2024-01-31', 'monthly'), '2025-02-01', '2025-02-28');
    r.yearlyLeap = C.occurrences(exp('y', 1, '2024-02-29', 'yearly'), '2024-01-01', '2028-12-31');
    r.weekly = C.occurrences(exp('w', 1, '2026-01-01', 'weekly'), '2026-01-01', '2026-01-31');
    r.weeklyMid = C.occurrences(exp('w', 1, '2026-01-01', 'weekly'), '2026-01-10', '2026-01-20');
    r.weeklyBefore = C.occurrences(exp('w', 1, '2026-01-01', 'weekly'), '2025-12-01', '2025-12-31');
    r.weeklyLeapCross = C.occurrences(exp('w', 1, '2024-02-22', 'weekly'), '2024-02-01', '2024-03-10');
    r.once = [C.occurrences(exp('o', 1, '2026-03-05', 'once'), '2026-03-01', '2026-03-31'), C.occurrences(exp('o', 1, '2026-03-05', 'once'), '2026-04-01', '2026-04-30')];
    r.monthlyStartMid = C.occurrences(exp('m', 1, '2026-03-15', 'monthly'), '2026-01-01', '2026-04-30');
    const dupItem = inc('d', 1000, '2026-05-01', 'monthly', 'cash');
    r.dup = C.totals([dupItem, dupItem, Object.assign({}, dupItem)], '2026-05-01', '2026-05-31').income;
    const items = [inc('a', 100000, '2026-01-01', 'monthly', 'cash'), inc('b', 50000, '2026-02-10', 'once', 'card'), exp('c', 30000, '2026-01-05', 'monthly', 'rent'), exp('e', 2500, '2026-01-07', 'weekly', 'food'), Object.assign(exp('f', 999, '2026-02-03', 'yearly', 'custom'), { customCategory: 'Gym' })];
    const feb = C.totals(items, '2026-02-01', '2026-02-28');
    r.feb = { income: feb.income, cash: feb.cash, card: feb.card, expense: feb.expense, left: feb.left, cats: Object.values(feb.byCategory).map(c => c.label + ':' + c.amount).sort() };
    let sumDays = 0, d = '2026-02-01';
    while (d <= '2026-02-28') { sumDays += C.totals(items, d, d).expense; d = C.addDays(d, 1); }
    r.dayVsMonth = [sumDays, feb.expense];
    let sumMonths = 0; for (let m = 1; m <= 12; m++) { const rg = C.periodRange('month', C.iso(2026, m, 1)); sumMonths += C.totals(items, rg.start, rg.end).left; }
    r.monthsVsYear = [sumMonths, C.totals(items, '2026-01-01', '2026-12-31').left];
    const empty = C.totals(items, '2025-06-01', '2025-06-30');
    r.empty = [empty.income, empty.expense, empty.left, empty.count];
    const ys = C.yearSummary([inc('s', 1000, '2026-01-01', 'monthly')], 2026, '2026-03-15');
    r.year = [ys.actual.income, ys.projected.income, ys.through];
    const ysFuture = C.yearSummary([inc('s', 1000, '2026-01-01', 'monthly')], 2027, '2026-03-15');
    r.yearFuture = [ysFuture.actual.income, ysFuture.projected.income];
    const ysPast = C.yearSummary([inc('s', 1000, '2026-01-01', 'monthly')], 2026, '2027-01-02');
    r.yearPast = [ysPast.actual.income, ysPast.projected.income];
    r.shift = [C.shiftAnchor('month', '2026-01-31', 1), C.shiftAnchor('month', '2026-03-31', -1), C.shiftAnchor('year', '2024-02-29', 1), C.shiftAnchor('day', '2024-02-28', 1), C.shiftAnchor('month', '2026-12-15', 1)];
    r.range = [C.periodRange('month', '2024-02-10'), C.periodRange('year', '2026-06-01'), C.periodRange('day', '2026-06-01')];
    const cum = C.dailyCumulative(items, 2026, 2);
    r.cum = [cum.length, cum[cum.length - 1].expense, feb.expense, C.dailyCumulative(items, 2024, 2).length];
    r.series = C.monthlySeries(items, 2026).reduce((s, m) => s + m.income - m.expense, 0);
    r.rescale = [C.rescale(1250, 2, 0), C.rescale(13, 0, 2), C.rescale(1234, 2, 3)];
    r.badDates = [C.parseISO('2026-02-29'), C.parseISO('2024-02-29') !== null, C.parseISO('2026-13-01'), C.parseISO('26-1-1')];
    return r; })()`);
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('calc: parseMoney to minor units', eq(calc.parse, [1250, 1250, 1200, 1, 1250, 123456, null, null, 1200, null, null, null, 100, 1234000, 1500]), JSON.stringify(calc.parse));
  check('calc: formatMinor', eq(calc.fmt, ['1,234.56', '-0.05', '1,000', '1.234', '0.00']), JSON.stringify(calc.fmt));
  check('calc: leap years and month lengths', eq(calc.leap, [true, false, true, false, 29, 28, 30]), JSON.stringify(calc.leap));
  check('calc: monthly on the 31st clamps to month end (leap Feb 29)', eq(calc.monthEnd, ['2024-01-31', '2024-02-29', '2024-03-31', '2024-04-30', '2024-05-31']), JSON.stringify(calc.monthEnd));
  check('calc: monthly on the 31st in normal Feb -> 28th', eq(calc.monthEnd2025, ['2025-02-28']), JSON.stringify(calc.monthEnd2025));
  check('calc: yearly Feb 29 -> Feb 28 in normal years', eq(calc.yearlyLeap, ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']), JSON.stringify(calc.yearlyLeap));
  check('calc: weekly occurrences', eq(calc.weekly, ['2026-01-01', '2026-01-08', '2026-01-15', '2026-01-22', '2026-01-29']), JSON.stringify(calc.weekly));
  check('calc: weekly inside a partial range', eq(calc.weeklyMid, ['2026-01-15']), JSON.stringify(calc.weeklyMid));
  check('calc: nothing before the start date', calc.weeklyBefore.length === 0);
  check('calc: weekly across Feb 29', eq(calc.weeklyLeapCross, ['2024-02-22', '2024-02-29', '2024-03-07']), JSON.stringify(calc.weeklyLeapCross));
  check('calc: one-time in / out of range', eq(calc.once, [['2026-03-05'], []]));
  check('calc: monthly starting mid-range', eq(calc.monthlyStartMid, ['2026-03-15', '2026-04-15']), JSON.stringify(calc.monthlyStartMid));
  check('calc: same item listed twice is counted once', calc.dup === 1000, String(calc.dup));
  check('calc: month totals with cash/card split and categories', eq(calc.feb, { income: 150000, cash: 100000, card: 50000, expense: 30000 + 4 * 2500 + 999, left: 150000 - 40999, cats: ['Food:10000', 'Gym:999', 'Rent:30000'] }), JSON.stringify(calc.feb));
  check('calc: sum of days equals month (no double counting)', calc.dayVsMonth[0] === calc.dayVsMonth[1], JSON.stringify(calc.dayVsMonth));
  check('calc: sum of months equals year', calc.monthsVsYear[0] === calc.monthsVsYear[1], JSON.stringify(calc.monthsVsYear));
  check('calc: empty month is all zeros', eq(calc.empty, [0, 0, 0, 0]));
  check('calc: year actual so far vs projected', eq(calc.year, [3000, 12000, '2026-03-15']), JSON.stringify(calc.year));
  check('calc: future year has no actual yet', eq(calc.yearFuture, [0, 12000]), JSON.stringify(calc.yearFuture));
  check('calc: finished year actual = projected', eq(calc.yearPast, [12000, 12000]), JSON.stringify(calc.yearPast));
  check('calc: date navigation keeps month ends', eq(calc.shift, ['2026-02-28', '2026-02-28', '2025-02-28', '2024-02-29', '2027-01-15']), JSON.stringify(calc.shift));
  check('calc: period ranges', eq(calc.range, [{ start: '2024-02-01', end: '2024-02-29' }, { start: '2026-01-01', end: '2026-12-31' }, { start: '2026-06-01', end: '2026-06-01' }]), JSON.stringify(calc.range));
  check('calc: daily running total matches month', calc.cum[0] === 28 && calc.cum[1] === calc.cum[2] && calc.cum[3] === 29, JSON.stringify(calc.cum));
  check('calc: monthly series sums to year', calc.series === calc.monthsVsYear[1], String(calc.series));
  check('calc: rescale between currencies', eq(calc.rescale, [13, 1300, 12340]), JSON.stringify(calc.rescale));
  check('calc: invalid dates rejected', eq(calc.badDates, [null, true, null, null]), JSON.stringify(calc.badDates));

  // ================= UI: start empty, settings =================
  const today = await page.eval(`window.BillCalc.todayISO()`);
  const ym = today.slice(0, 7);
  const d1 = ym + '-01', d5 = ym + '-05';
  const nextMonth = await page.eval(`window.BillCalc.shiftAnchor('month', ${q(d5)}, 1)`);

  await test('ui: starts empty', async () => {
    const s = await stored();
    const ph = await photoCount();
    const hasWelcome = await page.eval(`document.body.textContent.includes('Welcome')`);
    const left = await txt('#moneyLeft');
    check('ui: starts empty', s === null && ph.length === 0 && hasWelcome && /0[.,]00/.test(left), `stored=${JSON.stringify(s)} photos=${ph.length} moneyLeft=${left}`);
  });

  await test('ui: settings save name and currency', async () => {
    await goPage('settings');
    await page.eval(`(() => { document.querySelector('#sName').value = 'Test User'; document.querySelector('#sCur').value = 'USD'; document.querySelector('#sSave').click(); })()`);
    await page.waitFor(`document.querySelector('#hello').textContent === 'Hi, Test User'`);
    const s = await stored();
    check('ui: settings save name and currency', s.settings.name === 'Test User' && s.settings.currency === 'USD', JSON.stringify(s.settings));
  });

  // ================= UI: add income & expenses =================
  await test('ui: add income and expenses', async () => {
    await goPage('dashboard');
    await addItem({ kind: 'income', name: 'Main job', amount: '3000', date: d1, recur: 'monthly', type: 'cash' });
    await addItem({ kind: 'income', name: 'Car rent', amount: '500.50', date: d5, recur: 'once', type: 'card' });
    await addItem({ kind: 'expense', name: 'Rent', amount: '1200', date: d1, recur: 'monthly', category: 'rent', files: [smallPng] });
    await addItem({ kind: 'expense', name: 'Groceries', amount: '45.25', date: d5, recur: 'once', category: 'food' });
    await addItem({ kind: 'expense', name: 'Gym', amount: '30', date: d5, recur: 'once', category: 'custom', custom: 'Gym' });
    const s = await stored();
    check('ui: add income and expenses', s.items.length === 5 && s.items.find(i => i.name === 'Car rent').amount === 50050 && s.items.find(i => i.name === 'Gym').customCategory === 'Gym', JSON.stringify(s.items.map(i => [i.name, i.amount, i.recur])));
  });

  await test('ui: month totals on dashboard', async () => {
    await setView('month');
    const v = await page.eval(`return { left: document.querySelector('#moneyLeft').textContent, inc: document.querySelector('#totalIncome').textContent, cash: document.querySelector('#cashIncome').textContent, card: document.querySelector('#cardIncome').textContent, exp: document.querySelector('#totalExpense').textContent, bars: document.querySelectorAll('.fill').length, chart: !!document.querySelector('.chart svg path.line-path') }`);
    // income 3000 + 500.50 = 3500.50 ; expenses 1200 + 45.25 + 30 = 1275.25 ; left 2225.25
    check('ui: month totals on dashboard', v.left.includes('2,225.25') && v.inc.includes('3,500.50') && v.cash.includes('3,000.00') && v.card.includes('500.50') && v.exp.includes('1,275.25') && v.bars === 3 && v.chart, JSON.stringify(v));
  });

  await test('ui: day and year views', async () => {
    await setView('day');
    await page.eval(`document.querySelector('[data-action="today"]').click()`);
    // step back to day 5 of this month: Car rent (card 500.50) + Groceries 45.25 + Gym 30 -> left 425.25
    const steps = +today.slice(8) - 5;
    for (let i = 0; i < Math.abs(steps); i++) await page.eval(`document.querySelector('[data-action="${steps > 0 ? 'prev' : 'next'}"]').click()`);
    const day = await page.eval(`return { left: document.querySelector('#moneyLeft').textContent, card: document.querySelector('#cardIncome').textContent, cash: document.querySelector('#cashIncome').textContent }`);
    check('ui: day view totals', day.left.includes('425.25') && day.card.includes('500.50') && /0[.,]00/.test(day.cash), JSON.stringify(day));
    await page.eval(`document.querySelector('[data-action="today"]').click()`);
    await setView('year');
    const y = await page.eval(`return { actual: document.querySelector('#yearActual').textContent, projected: document.querySelector('#yearProjected').textContent, labels: document.body.textContent.includes('Actual so far') && document.body.textContent.includes('Projected full year') }`);
    check('ui: year view shows actual-so-far and projected, labelled', y.labels && y.actual.length > 0 && y.projected.length > 0, JSON.stringify(y));
    await setView('month');
  });

  // ================= Photos =================
  await test('photos: rejects non-picture files with a clear message', async () => {
    await openAdd();
    await clearToasts();
    await page.setFiles('#photoPick', [fakeJpg]);
    await page.waitFor(`document.querySelectorAll('#toasts .toast.error').length > 0`, 5000);
    const t1 = await lastToast();
    await clearToasts();
    await page.setFiles('#photoPick', [pdfFile]);
    await page.waitFor(`document.querySelectorAll('#toasts .toast.error').length > 0`, 5000);
    const t2 = await lastToast();
    const thumbs = await page.eval(`document.querySelectorAll('#thumbs .thumb-item').length`);
    await page.eval(`document.querySelector('.modal [data-close]').click()`);
    check('photos: rejects non-picture files with a clear message', /isn't a picture/.test(t1) && /isn't a picture/.test(t2) && thumbs === 0, t1 + ' | ' + t2);
  });

  await test('photos: large photo is shrunk before saving', async () => {
    await addItem({ kind: 'expense', name: 'Electricity', amount: '80', date: d5, recur: 'once', category: 'electricity', files: [bigPng] });
    const s = await stored();
    const el = s.items.find(i => i.name === 'Electricity');
    const ph = (await photoCount()).filter(p => p.expenseId === el.id);
    check('photos: large photo is shrunk before saving', ph.length === 1 && Math.max(ph[0].w, ph[0].h) <= 2200 && Math.max(ph[0].w, ph[0].h) >= 1600 && ph[0].type === 'image/jpeg', JSON.stringify(ph));
  });

  await test('photos: picture icon and full-size viewer', async () => {
    await goPage('expenses');
    const flags = await page.eval(`document.querySelectorAll('.row .photo-flag').length`);
    await page.eval(`document.querySelector('.row .photo-flag').click()`);
    await page.waitFor(`(() => { const i = document.querySelector('#vImg'); return i && i.complete && i.naturalWidth > 0; })()`);
    const v = await page.eval(`return { w: document.querySelector('#vImg').naturalWidth, dl: !!document.querySelector('#vDown').getAttribute('download'), del: !!document.querySelector('#vDel') }`);
    await page.eval(`document.querySelector('.modal [data-close]').click()`);
    check('photos: picture icon and full-size viewer', flags === 2 && v.w > 0 && v.dl && v.del, JSON.stringify({ flags, ...v }));
  });

  await test('photos: recurring bill photo belongs to that date only', async () => {
    await page.eval(`document.querySelector('[data-action="next"]').click()`);
    const rows = await page.eval(`return [...document.querySelectorAll('.row')].map(r => ({ name: r.querySelector('b').textContent, date: r.dataset.date, photo: !!r.querySelector('.photo-flag') }))`);
    const rent = rows.find(r => r.name === 'Rent');
    // attach a photo to next month's Rent bill via edit
    await page.eval(`[...document.querySelectorAll('.row')].find(r => r.querySelector('b').textContent === 'Rent').querySelector('[data-action="edit"]').click()`);
    await page.waitFor(`!!document.querySelector('#itemForm')`);
    const existingThumbs = await page.eval(`document.querySelectorAll('#thumbs .thumb-item').length`);
    const note = await page.eval(`document.querySelector('#photoNote').textContent`);
    await fillForm({ files: [smallPng] });
    await submitForm();
    const s = await stored();
    const rentItem = s.items.find(i => i.name === 'Rent');
    const ph = (await photoCount()).filter(p => p.expenseId === rentItem.id).map(p => p.occDate).sort();
    const rows2 = await page.eval(`return [...document.querySelectorAll('.row')].filter(r => r.querySelector('b').textContent === 'Rent').map(r => !!r.querySelector('.photo-flag'))`);
    check('photos: recurring bill photo belongs to that date only', rent && !rent.photo && existingThumbs === 0 && /only to the bill on/.test(note) && rentItem.date === d1 && JSON.stringify(ph) === JSON.stringify([d1, rent.date].sort()) && rows2[0] === true,
      JSON.stringify({ rent, existingThumbs, ph, rows2 }));
    await page.eval(`document.querySelector('[data-action="prev"]').click()`);
  });

  await test('ui: edit an item', async () => {
    await goPage('income');
    await page.eval(`[...document.querySelectorAll('.row')].find(r => r.querySelector('b').textContent === 'Main job').querySelector('[data-action="edit"]').click()`);
    await page.waitFor(`!!document.querySelector('#itemForm')`);
    await fillForm({ amount: '3100' });
    await submitForm();
    const s = await stored();
    const n = await page.eval(`document.querySelectorAll('.row').length`);
    check('ui: edit an item', s.items.find(i => i.name === 'Main job').amount === 310000 && s.items.length === 6 && n === 2, JSON.stringify({ n }));
  });

  await test('photos: Bill photos page with month and category filters', async () => {
    await goPage('photos');
    const all = await page.eval(`document.querySelectorAll('.photo-card').length`);
    const meta = await page.eval(`(() => { const c = document.querySelector('.photo-card'); return c ? c.textContent : ''; })()`);
    await page.eval(`(() => { const s = document.querySelector('#fCat'); s.value = 'electricity'; s.dispatchEvent(new Event('change')); })()`);
    const elec = await page.eval(`document.querySelectorAll('.photo-card').length`);
    await page.eval(`(() => { const s = document.querySelector('#fCat'); s.value = 'food'; s.dispatchEvent(new Event('change')); })()`);
    const food = await page.eval(`document.querySelectorAll('.photo-card').length`);
    const emptyMsg = await page.eval(`document.body.textContent.includes('No photos match')`);
    await page.eval(`document.querySelector('#fClear').click()`);
    await page.eval(`(() => { const s = document.querySelector('#fMonth'); s.value = ${q(nextMonth.slice(0, 7))}; s.dispatchEvent(new Event('change')); })()`);
    const nm = await page.eval(`document.querySelectorAll('.photo-card').length`);
    await page.eval(`document.querySelector('#fClear').click()`);
    check('photos: Bill photos page with month and category filters', all === 3 && elec === 1 && food === 0 && emptyMsg && nm === 1 && /\$/.test(meta), JSON.stringify({ all, elec, food, nm, meta }));
  });

  await test('photos: delete one photo from the viewer', async () => {
    const before = (await photoCount()).length;
    await page.eval(`[...document.querySelectorAll('.photo-card')].find(c => c.textContent.includes('Electricity')).click()`);
    await page.waitFor(`!!document.querySelector('#vDel')`);
    await page.eval(`document.querySelector('#vDel').click()`);
    await confirmOk();
    // the viewer stays open on the next photo
    await page.waitFor(`document.querySelector('#vCount') && document.querySelector('#vCount').textContent.endsWith('/ 2')`);
    const after = (await photoCount()).length;
    await page.eval(`document.querySelector('.modal [data-close]').click()`);
    const cards = await page.eval(`document.querySelectorAll('.photo-card').length`);
    check('photos: delete one photo from the viewer', after === before - 1 && cards === 2, JSON.stringify({ before, after, cards }));
  });

  await test('security: names are shown as text, not HTML', async () => {
    await page.eval(`window.__xss = 0`);
    await goPage('expenses');
    await addItem({ kind: 'expense', name: '<img src=x onerror="window.__xss=1">Bad', amount: '1', date: d5, recur: 'once', category: 'wifi' });
    await new Promise(r => setTimeout(r, 300));
    const v = await page.eval(`return { xss: window.__xss, imgs: document.querySelectorAll('.row img').length, shown: document.body.textContent.includes('<img src=x') }`);
    check('security: names are shown as text, not HTML', v.xss === 0 && v.imgs === 0 && v.shown, JSON.stringify(v));
    // remove it again (no photos -> simple confirm)
    await page.eval(`[...document.querySelectorAll('.row')].find(r => r.textContent.includes('<img src=x')).querySelector('[data-action="delete"]').click()`);
    await confirmOk();
  });

  await test('storage full: clear message and nothing half-saved', async () => {
    const beforeItems = (await stored()).items.length;
    const beforePhotos = (await photoCount()).length;
    await openAdd();
    await fillForm({ kind: 'expense', name: 'Quota test', amount: '5', date: d5, recur: 'once', category: 'food', files: [smallPng] });
    await page.eval(`window.__origPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }`);
    await page.eval(`document.querySelector('#fSave').click()`);
    await page.waitFor(`/Storage is full/.test(document.querySelector('#formErr').textContent)`);
    await page.eval(`IDBObjectStore.prototype.put = window.__origPut`);
    await page.eval(`document.querySelector('.modal [data-close]').click()`);
    await clearToasts();
    // localStorage full
    await page.eval(`window.__origSet = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new DOMException('full', 'QuotaExceededError'); }`);
    await openAdd();
    await fillForm({ kind: 'income', name: 'LS quota test', amount: '5', date: d5, recur: 'once', type: 'cash' });
    await page.eval(`document.querySelector('#fSave').click()`);
    await page.waitFor(`[...document.querySelectorAll('#toasts .toast')].some(t => /Storage is full/.test(t.textContent))`);
    await page.eval(`Storage.prototype.setItem = window.__origSet`);
    await page.eval(`document.querySelector('.modal [data-close]').click()`);
    const afterItems = (await stored()).items.length;
    const afterPhotos = (await photoCount()).length;
    const live = await page.eval(`document.body.textContent.includes('Quota test') || document.body.textContent.includes('LS quota test')`);
    check('storage full: clear message and nothing half-saved', beforeItems === afterItems && beforePhotos === afterPhotos && !live, JSON.stringify({ beforeItems, afterItems, beforePhotos, afterPhotos, live }));
  });

  // ================= Reopen the browser =================
  const snapshot = { items: (await stored()).items, photos: await photoCount() };
  await test('saving: data and photos survive a browser restart', async () => {
    await browser.close();
    browser = await Browser.launch(profile, PORT + 1);
    await browser.setDownloads(downloads);
    page = await browser.page();
    await page.viewport(1440, 900);
    await page.goto(APP_URL + '#expenses');
    const s = await stored();
    const ph = await photoCount();
    const flags = await page.eval(`document.querySelectorAll('.row .photo-flag').length`);
    await page.eval(`document.querySelector('.row .photo-flag').click()`);
    await page.waitFor(`(() => { const i = document.querySelector('#vImg'); return i && i.complete && i.naturalWidth > 0; })()`);
    await page.eval(`document.querySelector('.modal [data-close]').click()`);
    check('saving: data and photos survive a browser restart', JSON.stringify(s.items) === JSON.stringify(snapshot.items) && ph.length === snapshot.photos.length && ph.length === 2 && flags === 1 && s.settings.name === 'Test User', JSON.stringify({ items: s.items.length, photos: ph.length, flags }));
  });

  // ================= Backup =================
  let backupFile = null, backup = null;
  await test('backup: export one JSON file with photos', async () => {
    await goPage('settings');
    fs.readdirSync(downloads).forEach(f => fs.unlinkSync(path.join(downloads, f)));
    await page.eval(`document.querySelector('#sExport').click()`);
    for (let i = 0; i < 100 && !backupFile; i++) {
      const f = fs.readdirSync(downloads).filter(n => n.endsWith('.json'));
      if (f.length) backupFile = path.join(downloads, f[0]);
      else await new Promise(r => setTimeout(r, 100));
    }
    await new Promise(r => setTimeout(r, 300));
    backup = JSON.parse(fs.readFileSync(backupFile, 'utf8'));
    check('backup: export one JSON file with photos', backup.app === 'bill-tracker' && backup.items.length === snapshot.items.length && backup.photos.length === 2 && backup.photos.every(p => /^data:image\/(jpeg|png);base64,/.test(p.data)) && /bill-tracker-backup-\d{4}-\d{2}-\d{2}\.json$/.test(backupFile),
      path.basename(backupFile || 'none') + ' items=' + backup?.items.length + ' photos=' + backup?.photos.length);
  });

  async function importExpectFail(name, content, re) {
    await test(name, async () => {
      const before = { s: JSON.stringify(await stored()), p: JSON.stringify(await photoCount()) };
      const f = path.join(work, name.replace(/\W+/g, '_') + '.json');
      fs.writeFileSync(f, content);
      await clearToasts();
      await page.setFiles('#importFile', [f]);
      await page.waitFor(`document.querySelectorAll('#toasts .toast.error').length > 0`, 8000);
      const t = await lastToast();
      const dialog = await page.eval(`!!document.querySelector('[data-ok]')`);
      const after = { s: JSON.stringify(await stored()), p: JSON.stringify(await photoCount()) };
      check(name, before.s === after.s && before.p === after.p && !dialog && re.test(t), t);
    });
  }
  await importExpectFail('backup: rejects a file that is not JSON', 'not json at all {', /not JSON/);
  await importExpectFail('backup: rejects JSON from another app', JSON.stringify({ hello: 1 }), /isn't a Bill Tracker backup/);
  await importExpectFail('backup: rejects a damaged item', JSON.stringify({ ...backup, items: [...backup.items, { id: 'x', kind: 'expense', name: 'X', amount: -5, date: '2026-02-30', recur: 'monthly', category: 'rent' }] }), /damaged/);
  await importExpectFail('backup: rejects a damaged photo', JSON.stringify({ ...backup, photos: [{ ...backup.photos[0], data: 'data:image/png;base64,AAAA' }] }), /not a valid picture/);

  await test('backup: cancel keeps current data', async () => {
    const before = JSON.stringify(await stored());
    const f = path.join(work, 'other.json');
    fs.writeFileSync(f, JSON.stringify({ ...backup, items: [], photos: [] }));
    await page.setFiles('#importFile', [f]);
    await confirmCancel();
    check('backup: cancel keeps current data', JSON.stringify(await stored()) === before);
  });

  await test('backup: failed photo write keeps current data', async () => {
    const before = { s: JSON.stringify(await stored()), p: JSON.stringify(await photoCount()) };
    const f = path.join(work, 'empty-backup.json');
    fs.writeFileSync(f, JSON.stringify({ ...backup, items: [], photos: [] }));
    await clearToasts();
    await page.eval(`window.__origClear = IDBObjectStore.prototype.clear; IDBObjectStore.prototype.clear = function () { throw new DOMException('full', 'QuotaExceededError'); }`);
    await page.setFiles('#importFile', [f]);
    await confirmOk();
    await page.waitFor(`document.querySelectorAll('#toasts .toast.error').length > 0`, 8000);
    const t = await lastToast();
    await page.eval(`IDBObjectStore.prototype.clear = window.__origClear`);
    const after = { s: JSON.stringify(await stored()), p: JSON.stringify(await photoCount()) };
    check('backup: failed photo write keeps current data', before.s === after.s && before.p === after.p && /not changed/.test(t), t);
  });

  // ================= Delete with photos, then restore =================
  await test('delete: deleting an expense asks, then deletes its photos', async () => {
    await goPage('expenses');
    const rent = (await stored()).items.find(i => i.name === 'Rent');
    await page.eval(`[...document.querySelectorAll('.row')].find(r => r.querySelector('b').textContent === 'Rent').querySelector('[data-action="delete"]').click()`);
    await page.waitFor(`!!document.querySelector('[data-ok]')`);
    const msg = await page.eval(`document.querySelector('.modal p').textContent`);
    await confirmOk();
    const s = await stored();
    const ph = (await photoCount()).filter(p => p.expenseId === rent.id);
    check('delete: deleting an expense asks, then deletes its photos', /2 bill photos will be deleted/.test(msg) && /all its repeats/.test(msg) && !s.items.some(i => i.id === rent.id) && ph.length === 0, msg);
  });

  await test('backup: import restores data and photos', async () => {
    await goPage('settings');
    await page.setFiles('#importFile', [backupFile]);
    await page.waitFor(`!!document.querySelector('[data-ok]')`);
    const msg = await page.eval(`document.querySelector('.modal p').textContent`);
    await confirmOk();
    await page.waitFor(`[...document.querySelectorAll('#toasts .toast')].some(t => /Backup restored/.test(t.textContent))`, 8000);
    const s = await stored();
    const ph = await photoCount();
    await goPage('photos');
    await page.waitFor(`document.querySelectorAll('.photo-card img').length === 2 && [...document.querySelectorAll('.photo-card img')].every(i => i.complete && i.naturalWidth > 0)`, 8000);
    check('backup: import restores data and photos', /Replace/.test(await page.eval(`document.title`)) === false && /2 photos/.test(msg) && JSON.stringify(s.items) === JSON.stringify(snapshot.items) && ph.length === 2 && JSON.stringify(ph.map(p => p.id).sort()) === JSON.stringify(snapshot.photos.map(p => p.id).sort()), msg);
  });

  await test('backup: restored photos survive another restart', async () => {
    await browser.close();
    browser = await Browser.launch(profile, PORT + 2);
    page = await browser.page();
    await page.viewport(1440, 900);
    await page.goto(APP_URL + '#photos');
    await page.waitFor(`document.querySelectorAll('.photo-card img').length === 2 && [...document.querySelectorAll('.photo-card img')].every(i => i.complete && i.naturalWidth > 0)`, 8000);
    check('backup: restored photos survive another restart', true);
  });

  await test('saving: unreadable saved data never deletes photos', async () => {
    const raw = await page.eval(`localStorage.getItem('billTracker.v1')`);
    const before = (await photoCount()).length;
    await page.eval(`localStorage.setItem('billTracker.v1', '{"broken": tru')`);
    await page.ws.send('Page.reload'); await new Promise(r => setTimeout(r, 300));
    await page.waitFor(`document.body.dataset.ready === "1"`);
    await new Promise(r => setTimeout(r, 300));
    const after = (await photoCount()).length;
    const msg = await lastToast();
    const copy = await page.eval(`localStorage.getItem('billTracker.v1.unreadable')`);
    await page.eval(`localStorage.setItem('billTracker.v1', ${JSON.stringify(raw)}); localStorage.removeItem('billTracker.v1.unreadable'); true`);
    await page.ws.send('Page.reload'); await new Promise(r => setTimeout(r, 300));
    await page.waitFor(`document.body.dataset.ready === "1"`);
    const restored = (await photoCount()).length;
    check('saving: unreadable saved data never deletes photos', before === 2 && after === 2 && restored === 2 && /could not be read/.test(msg) && copy === '{"broken": tru', JSON.stringify({ before, after, restored, msg }));
  });

  await test('ui: odd page names in the address are ignored', async () => {
    await page.eval(`location.hash = '#constructor'`);
    await new Promise(r => setTimeout(r, 200));
    const title = await txt('#pageTitle');
    check('ui: odd page names in the address are ignored', !/function/.test(title) && title.length < 30, title);
  });

  await test('privacy: no network requests, CSP blocks outside resources', async () => {
    const v = await page.eval(`return { res: performance.getEntriesByType('resource').map(e => e.name).filter(n => !/^(blob|data):/.test(n)), csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]').content }`);
    check('privacy: no network requests, CSP blocks outside resources', v.res.length === 0 && /default-src 'none'/.test(v.csp), JSON.stringify(v));
  });

  await test('ui: delete income', async () => {
    await goPage('income');
    const n = (await stored()).items.length;
    await page.eval(`[...document.querySelectorAll('.row')].find(r => r.querySelector('b').textContent === 'Car rent').querySelector('[data-action="delete"]').click()`);
    await confirmOk();
    check('ui: delete income', (await stored()).items.length === n - 1);
  });

  await test('no page errors', async () => {
    check('no page errors', page.console.length === 0, page.console.join(' | '));
  });
}

try { await main(); }
catch (e) { check('test run crashed', false, e.stack); }
finally {
  if (browser) await browser.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); fs.rmSync(work, { recursive: true, force: true }); } catch (_) {}
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
console.log(failed.length ? 'FAIL ' + failed.map(f => f.name).join('; ') : 'PASS');
process.exit(failed.length ? 1 : 0);
