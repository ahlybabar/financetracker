# OUR FINANCES — Couple's Personal Finance & Savings Tracker

**Building our future, one month at a time.**

A static, minimalist, Apple-inspired personal finance and monthly savings web application built for **Ali** and **Centein**. Designed specifically for free static hosting on **GitHub Pages** with zero server-side dependencies.

---

## Architecture & Browser-Only Storage

- **Frontend:** Pure HTML5, CSS3, and Vanilla JavaScript (no frameworks, no build tools, no PHP, no MySQL, no Node.js).
- **Database:** Browser-native **IndexedDB** (`couple_finance_tracker`, schema v1) storing all financial records in integer Philippine centavos (`amountCentavos` / `incomeCentavos`) for exact arithmetic.
- **Backup & Transfer:** Versioned `.json` export and validated import/restore (`our-finances-backup`), plus optional `.csv` exports for monthly expenses and annual summaries.
- **UI Preferences Only:** `localStorage` stores only non-financial interface preferences (`theme`, `last_profile`), while `sessionStorage` stores the active session's selected year/month.
- **PWA App Shell:** Relative-path `manifest.webmanifest` and `service-worker.js` cache static UI files only (never financial records).

### Important Storage & Device Limitations

1. **Stored per browser profile and website origin:** IndexedDB data exists solely inside the browser profile where it was created.
2. **No automatic cross-device sync:** Changes do **not** sync automatically between Ali's phone, Centein's phone, a desktop browser, or different browsers on the same computer.
3. **Transferring data:** Use **Data & Backups &rarr; Download JSON Backup** to export your data and import it on another browser or device.
4. **No login or encryption lock:** Profile cards (`Ali`, `Centein`, `Combined`) are a workspace switcher, not authentication. Anyone using the same browser profile can access the stored records.
5. **Static hosting reality:** GitHub Pages serves static files only and never writes changes back into the repository or hosted JSON files.

---

## Key Features

- **Separate Personal Spaces:** Ali and Centein maintain independent monthly incomes, expense records, custom/archived categories, and completion statuses. Ali's default categories (`Grandma's Allowance`, `Groceries`, `Gas`, `Gym`, `Girlfriend Dates`, `Miscellaneous`) are seeded only once on initial setup and never copied into Centein's profile.
- **Instant Autosave:** Monthly income inputs (debounced + blur flush) and all expense/category/completion actions persist automatically to IndexedDB and display **Saved on this device** only after `transaction.oncomplete` succeeds.
- **Asia/Manila Period Tracking:** Defaults to the current month and year in `Asia/Manila`, supports dynamic navigation to any historical or future year (`2026`, `2027`, `2028`, ...), and never alters or deletes historical months.
- **Data Completeness Rules:** Separates **Unrecorded**, **Incomplete**, and **Complete** months. Annual, quarterly, YTD, multi-month, and combined household finalized totals count **Complete** months only and display incomplete periods separately as provisional.
- **Savings Filters:** Monthly, Multiple Months (including non-consecutive), Quarterly (Q1–Q4), Annually, and Custom Date Range (filtering expenses by exact transaction date without silently prorating monthly income).
- **Combined Couple's Dashboard (`OUR FINANCIAL JOURNEY`):** Aggregates `Combined Savings = Ali's Savings + Centein's Savings` without altering personal records or double-counting internal transfers.
- **Data-Based Insights & Native SVG Charts:** Monthly budget progress, transparent health indicator, category doughnut & breakdown bars, 12-month savings chart, combined comparison chart, and optional 50/30/20 reference guide.

---

## Project Structure

```text
AliCenteinFinanceV2/
├── index.html
├── styles.css
├── script.js
├── manifest.webmanifest
├── service-worker.js
├── README.md
├── assets/
│   └── icons/
│       ├── icon.svg
│       ├── icon-192.png
│       └── icon-512.png
└── js/
    ├── constants.js          # App constants, Asia/Manila date helpers, defaults
    ├── calculations.js       # Integer-centavo parsing, formatting, period/combined math
    ├── database.js           # IndexedDB open, schema upgrade, transaction wrapper
    ├── data-access.js        # Idempotent seeding and CRUD operations per store
    ├── backup-restore.js     # JSON export/validation/merge-replace plan + CSV exports
    ├── insights.js           # Monthly health indicator and data-driven insights
    ├── charts.js             # Native SVG doughnut, savings bar/line, and combined charts
    └── ui.js                 # Dashboard views, modals, autosave, and event handlers
```

---

## GitHub Pages Deployment Instructions

All asset, manifest, and service-worker URLs use relative paths (`./...`) so the app works cleanly under a project subpath such as `https://YOUR-USERNAME.github.io/AliCenteinFinanceV2/`.

1. Create a GitHub repository (for example, `AliCenteinFinanceV2`).
2. Add all files in this directory to the repository, commit, and push to `main`.
3. In GitHub, open **Settings &rarr; Pages**.
4. Under **Build and deployment**, select **Deploy from a branch**, pick `main` and `/ (root)`, then click **Save**.
5. Wait 1–2 minutes for GitHub Pages to publish `https://YOUR-USERNAME.github.io/YOUR-REPOSITORY/`.
6. Open the published HTTPS URL in your browser.
7. Verify that the status pill reads **IndexedDB Ready**, add a test record, refresh the page to confirm persistence, and test exporting and importing a JSON backup.

---

## Testing Guide (13 Core Scenarios)

1. **User Separation:** Enter `30000` for Ali and `25000` for Centein in January; verify each personal dashboard displays only its own income while **Our Financial Journey** shows `₱55,000.00` combined income.
2. **Expense Calculations:** Under Ali (₱30,000 income), add `Grandma's Allowance` ₱10,000, `Groceries` ₱5,000, `Gas` ₱1,500, `Gym` ₱1,200, `Girlfriend Dates` ₱2,000, `Miscellaneous` ₱800 &rarr; Total Expenses `₱20,500.00`, Remaining Balance & Monthly Savings `₱9,500.00`.
3. **Automatic Saving:** Add an expense, wait for **Saved on this device**, reload the browser, and verify the expense remains.
4. **Month Switching:** Switch from January to February and back; confirm January records remain unchanged.
5. **Year Switching:** Switch from `2026` to `2027` and back; confirm `2026` data persists cleanly.
6. **Savings Calculations & Filters:** Verify Monthly, Multiple Months, Quarterly, Annually, and Custom Date Range filters properly separate Complete vs Incomplete/Provisional totals.
7. **Combined Dashboard:** Confirm Combined Savings equals Ali's + Centein's savings and marks partial months as `Partial / Provisional`.
8. **Mobile Responsiveness:** Test at 375px mobile width; confirm cards stack cleanly, expense cards replace wide tables, bottom navigation fits without horizontal overflow, and modals remain usable.
9. **Browser Isolation:** Open in a different browser/profile and confirm it starts with an empty separate IndexedDB database; transfer data via JSON export/import.
10. **Invalid Financial Data:** Enter negative numbers (`-100`), empty amounts, malformed decimals (`12.345`, `12.`), invalid dates (`2026-02-30`), and corrupted JSON backups; confirm all are rejected safely.
11. **JSON Backup & Restore:** Export backup, clear or replace in test storage, import backup, and verify full restoration of users, categories, monthly records, and expenses.
12. **Duplicate Prevention:** Reload repeatedly and verify only 2 users and Ali's 6 default categories exist; edit an existing month's income and verify only one `monthlyRecords` entry exists for that `(userId, year, month)`.
13. **Transaction Failure Handling:** Verify that when an IndexedDB transaction aborts or storage is unavailable, the UI displays an error status instead of **Saved on this device**.
