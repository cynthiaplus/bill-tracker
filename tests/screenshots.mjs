// Takes screenshots of every page at laptop and phone size. Run: node tests/screenshots.mjs
// Writes PNGs to a temp folder (never into the project) and prints their paths.
import fs from 'node:fs';
import path from 'node:path';
import { Browser, APP_URL, tempDir } from './cdp.mjs';

const out = tempDir('shots');
const port = 9850 + Math.floor(Math.random() * 100);
let browser, page;
const shots = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function shot(name) { await sleep(900); const f = path.join(out, name + '.png'); await page.screenshot(f); shots.push(f); }

const SIZES = [['laptop', 1440, 900, false], ['phone', 390, 844, true]];

// Sample data (made-up numbers, only inside the temp profile).
const seed = `return (async () => {
  const C = window.BillCalc, t = C.todayISO(), ym = t.slice(0, 7), y = t.slice(0, 4);
  const items = [
    { id: 's1', kind: 'income', name: 'Main job', amount: 420000, date: y + '-01-01', recur: 'monthly', type: 'card' },
    { id: 's2', kind: 'income', name: 'Car rent', amount: 60000, date: y + '-01-03', recur: 'monthly', type: 'cash' },
    { id: 's3', kind: 'income', name: 'Freelance', amount: 85000, date: ym + '-09', recur: 'once', type: 'cash' },
    { id: 's4', kind: 'expense', name: 'Apartment rent', amount: 140000, date: y + '-01-01', recur: 'monthly', category: 'rent' },
    { id: 's5', kind: 'expense', name: 'Electricity', amount: 9800, date: y + '-01-12', recur: 'monthly', category: 'electricity' },
    { id: 's6', kind: 'expense', name: 'Groceries', amount: 6500, date: y + '-01-04', recur: 'weekly', category: 'food' },
    { id: 's7', kind: 'expense', name: 'Home Wi-Fi', amount: 4500, date: y + '-01-15', recur: 'monthly', category: 'wifi' },
    { id: 's8', kind: 'expense', name: 'Gym', amount: 3500, date: y + '-01-02', recur: 'monthly', category: 'custom', customCategory: 'Gym' }
  ];
  localStorage.setItem('billTracker.v1', JSON.stringify({ version: 1, settings: { name: 'Alex', currency: 'USD' }, items }));
  const mk = (title, amt) => new Promise(r => { const c = document.createElement('canvas'); c.width = 600; c.height = 800; const g = c.getContext('2d');
    g.fillStyle = '#f7f5ee'; g.fillRect(0, 0, 600, 800); g.fillStyle = '#222'; g.font = 'bold 40px sans-serif'; g.fillText(title, 40, 90);
    g.font = '24px sans-serif'; for (let i = 0; i < 12; i++) g.fillText('Item ' + (i + 1) + '  ........  ' + (i * 3 + 7) + '.00', 40, 170 + i * 40);
    g.font = 'bold 34px sans-serif'; g.fillText('TOTAL  ' + amt, 40, 720); c.toBlob(r, 'image/jpeg', .85); });
  const photos = [
    { id: 'ph1', expenseId: 's5', occDate: ym + '-12', blob: await mk('ELECTRICITY CO.', '98.00') },
    { id: 'ph2', expenseId: 's4', occDate: ym + '-01', blob: await mk('RENT RECEIPT', '1,400.00') },
    { id: 'ph3', expenseId: 's7', occDate: ym + '-15', blob: await mk('WI-FI INVOICE', '45.00') }
  ];
  await new Promise((res, rej) => { const o = indexedDB.open('billTrackerPhotos', 1);
    o.onupgradeneeded = () => { const s = o.result.createObjectStore('photos', { keyPath: 'id' }); s.createIndex('expenseId', 'expenseId'); };
    o.onsuccess = () => { const tx = o.result.transaction('photos', 'readwrite'); photos.forEach((p, i) => tx.objectStore('photos').put(Object.assign(p, { type: 'image/jpeg', w: 600, h: 800, size: p.blob.size, name: 'bill.jpg', createdAt: i }))); tx.oncomplete = () => { o.result.close(); res(); }; tx.onerror = () => rej(tx.error); };
  });
  return true; })()`;

for (const [label, w, h, mobile] of SIZES) {
  const profile = tempDir('shot-profile');   // fresh, empty browser profile per size
  browser = await Browser.launch(profile, port + (mobile ? 1 : 0));
  page = await browser.page();
  await page.viewport(w, h, mobile);
  await page.goto(APP_URL + '#dashboard');
  await shot(`${label}-01-empty-dashboard`);
  await page.eval(`location.hash = '#photos'`); await shot(`${label}-02-empty-photos`);
  await page.eval(seed);
  await page.ws.send('Page.reload'); await sleep(300); await page.waitFor('document.body.dataset.ready === "1"');
  await page.eval(`location.hash = '#dashboard'`); await shot(`${label}-03-dashboard-month`);
  await page.eval(`document.querySelector('[data-view="day"]').click()`); await shot(`${label}-04-dashboard-day`);
  await page.eval(`document.querySelector('[data-view="year"]').click()`); await shot(`${label}-05-dashboard-year`);
  if (mobile) { await page.eval(`window.scrollTo(0, document.body.scrollHeight)`); await shot(`${label}-05b-dashboard-year-scrolled`); await page.eval(`window.scrollTo(0, 0)`); }
  await page.eval(`document.querySelector('[data-view="month"]').click()`);
  await page.eval(`location.hash = '#income'`); await shot(`${label}-06-income`);
  await page.eval(`location.hash = '#expenses'`); await shot(`${label}-07-expenses`);
  await page.eval(`location.hash = '#photos'`); await shot(`${label}-08-photos`);
  await page.eval(`document.querySelector('.photo-card').click()`); await shot(`${label}-09-photo-viewer`);
  await page.eval(`document.querySelector('.modal [data-close]').click()`);
  await page.eval(`location.hash = '#settings'`); await shot(`${label}-10-settings`);
  await page.eval(`location.hash = '#expenses'`); await sleep(200);
  await page.eval(`[...document.querySelectorAll('.row')].find(r => r.querySelector('.photo-flag')).querySelector('[data-action="edit"]').click()`); await shot(`${label}-11-edit-expense-form`);
  await page.eval(`document.querySelector('.modal [data-close]').click()`);
  await page.eval(`document.querySelector('[data-action="add"]').click()`);
  await page.eval(`document.querySelector('[data-k="income"]').click()`); await shot(`${label}-12-add-income-form`);
  await page.eval(`document.querySelector('.modal [data-close]').click()`);
  await browser.close();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) {}
}
console.log('Screenshots written to: ' + out);
shots.forEach(s => console.log(s));
