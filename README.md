# Bill Tracker

A personal bill and income tracker that runs entirely on your own computer.
The whole app is one file, `index.html`, with no server, no login, no internet and no outside libraries.

## How to open it

1. Double-click `index.html`.
2. It opens in your default browser (Chrome, Edge, Firefox or Safari).
3. Bookmark it if you like. Always open the **same file in the same browser**, because your data is saved in that browser.

On a phone, copy `index.html` to the phone and open it in the browser. Data stays on that device only.

## What it does

- **Income**: amount, date, your own name for it (e.g. "Main job", "Car rent"), and whether it came as cash or card.
- **Expenses**: amount, date, name, and a category (rent, electricity, food, Wi-Fi, or your own).
- **Repeats**: one-time, weekly, monthly or yearly. A bill on the 31st becomes the 28th/29th in February and goes back to the 31st after that. Nothing is ever counted twice.
- **Day / Month / Year views** with total income, total expenses and money left. Cash and card income are shown separately.
- **Year view**: "Actual so far" (Jan 1 up to today) and "Projected full year" (everything scheduled for the year).
- **Bill photos**: attach photos of paper bills (JPG, PNG, WebP) to expenses, or take one with your phone camera. Large photos are shrunk to a readable size. For repeating bills, each photo belongs only to the bill on that date. See all photos on the *Bill photos* page, filtered by month and category.
- **Settings**: your name and currency.
- **Backup**: *Export backup* saves one JSON file with everything, including photos. *Import backup* checks the file first and asks before replacing your data. If an import fails, your current data stays unchanged.

## Where your data lives

- Income, expenses and settings: the browser's `localStorage`.
- Photos: the browser's `IndexedDB`.
- Nothing is ever uploaded. The page blocks all network access with a Content-Security-Policy.

Clearing your browser's site data deletes everything, so export a backup now and then. Backup files contain your private data and photos, so keep them safe. They are excluded from git by `.gitignore`.

Money is stored as whole numbers in the currency's smallest unit (e.g. cents), so totals never pick up rounding errors.

## For developers

- All calculations are in the section marked `CALCULATIONS` in `index.html` (exposed as `window.BillCalc`).
- `node tests/run-tests.mjs` runs the end-to-end tests in headless Chrome or Edge, using a throwaway profile (Node 22 or newer, no npm install needed).
- `node tests/screenshots.mjs` saves screenshots of every page at laptop and phone size to a temp folder.
- `.claude/agents/` holds the `tester`, `ui-checker` and `reviewer` Claude Code subagents.
