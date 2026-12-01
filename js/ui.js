(function (root) {
  'use strict';

  const {
    COUPLE_DASHBOARD_NAME,
    MONTH_NAMES,
    MONTH_SHORT,
    STORAGE_KEYS,
    MIN_YEAR,
    MAX_YEAR,
    getManilaDateParts
  } = root.OurFinances.constants;

  const {
    formatCentavos,
    centavosToInputValue,
    parsePesoToCentavos,
    isValidIsoDate,
    formatShortDate,
    formatFullDate,
    computeMonthSummary,
    computeYearMonthSummaries,
    aggregateMonthSummaries,
    computeCategoryBreakdown,
    computeCustomDateRangeSummary,
    computeCombinedMonthSummary,
    computeCombinedYearSummaries,
    aggregateCombinedSummaries,
    getAvailableYears
  } = root.OurFinances.calculations;

  const dataAccess = root.OurFinances.dataAccess;
  const backupRestore = root.OurFinances.backupRestore;
  const cloudSync = root.OurFinances.cloudSync;
  const insightsMod = root.OurFinances.insights;
  const chartsMod = root.OurFinances.charts;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const LUCIDE_PATHS = {
    plus: '<path d="M5 12h14"></path><path d="M12 5v14"></path>',
    'arrow-right': '<path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path>',
    pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path>',
    'trash-2': '<path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path><line x1="10" x2="10" y1="11" y2="17"></line><line x1="14" x2="14" y1="11" y2="17"></line>',
    search: '<circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path>',
    x: '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>',
    calendar: '<rect width="18" height="18" x="3" y="4" rx="2"></rect><line x1="16" x2="16" y1="2" y2="6"></line><line x1="8" x2="8" y1="2" y2="6"></line><line x1="3" x2="21" y1="10" y2="10"></line>'
  };

  function iconSvg(name, size = 15) {
    const inner = LUCIDE_PATHS[name] || '';
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  }

  function safeStorageGet(storage, key) {
    try {
      return storage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  function safeStorageSet(storage, key, value) {
    try {
      storage.setItem(key, value);
    } catch (_) {}
  }

  function createAppController() {
    const manilaNow = getManilaDateParts();
    const currentManilaPeriod = `${manilaNow.year}-${String(manilaNow.month).padStart(2, '0')}`;
    const savedSessionPeriod = safeStorageGet(sessionStorage, STORAGE_KEYS.SESSION_MANILA_MONTH);

    let initialYear = manilaNow.year;
    let initialMonth = manilaNow.month;

    if (savedSessionPeriod === currentManilaPeriod) {
      const sy = Number(safeStorageGet(sessionStorage, STORAGE_KEYS.SESSION_YEAR));
      const sm = Number(safeStorageGet(sessionStorage, STORAGE_KEYS.SESSION_MONTH));
      if (Number.isInteger(sy) && sy >= MIN_YEAR && sy <= MAX_YEAR) initialYear = sy;
      if (Number.isInteger(sm) && sm >= 1 && sm <= 12) initialMonth = sm;
    } else {
      safeStorageSet(sessionStorage, STORAGE_KEYS.SESSION_MANILA_MONTH, currentManilaPeriod);
      safeStorageSet(sessionStorage, STORAGE_KEYS.SESSION_YEAR, String(initialYear));
      safeStorageSet(sessionStorage, STORAGE_KEYS.SESSION_MONTH, String(initialMonth));
    }

    const lastProfilePref = safeStorageGet(localStorage, STORAGE_KEYS.LAST_PROFILE);
    const lastIndivPref = safeStorageGet(localStorage, STORAGE_KEYS.LAST_INDIVIDUAL);

    const state = {
      dbReady: false,
      snapshot: {
        users: [],
        monthlyRecords: [],
        categories: [],
        expenses: [],
        savingsTransactions: []
      },
      activeProfile: ['ali', 'centein', 'combined'].includes(lastProfilePref) ? lastProfilePref : 'welcome',
      selectedIndividualUserId: lastIndivPref === 'centein' ? 'centein' : 'ali',
      activeView: lastProfilePref === 'combined' ? 'combined' : 'overview',
      selectedYear: initialYear,
      selectedMonth: initialMonth,
      savingsFilterMode: 'monthly',
      multiMonths: [initialMonth],
      selectedQuarter: Math.ceil(initialMonth / 3),
      customStartDate: `${initialYear}-${String(initialMonth).padStart(2, '0')}-01`,
      customEndDate: manilaNow.isoDate.startsWith(`${initialYear}-${String(initialMonth).padStart(2, '0')}`)
        ? manilaNow.isoDate
        : `${initialYear}-${String(initialMonth).padStart(2, '0')}-${String(new Date(Date.UTC(initialYear, initialMonth, 0)).getUTCDate()).padStart(2, '0')}`,
      expenseSearchQuery: '',
      expenseCategoryFilter: 'all',
      showExpenseCalendar: false,
      show503020Guide: false,
      pendingBackupAnalysis: null,
      pendingBackupFilename: '',
      theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
      incomeWriteSeq: 0,
      incomeDebounceTimer: null,
      incomeDirty: false
    };

    const dom = {
      fatalBanner: document.getElementById('db-fatal-banner'),
      fatalTitle: document.getElementById('db-fatal-title'),
      fatalMessage: document.getElementById('db-fatal-message'),
      welcomeView: document.getElementById('welcome-view'),
      appShell: document.getElementById('app-shell'),
      periodBar: document.getElementById('period-selector-bar'),
      yearSelect: document.getElementById('year-select'),
      monthStrip: document.getElementById('month-selector-strip'),
      headerPeriodPill: document.getElementById('header-period-pill'),
      statusPill: document.getElementById('storage-status-pill'),
      statusText: document.getElementById('storage-status-text'),
      mainContent: document.getElementById('main-content'),
      modalRoot: document.getElementById('modal-root'),
      toastContainer: document.getElementById('toast-container')
    };

    function setStorageStatus(kind, text) {
      if (!dom.statusPill || !dom.statusText) return;
      dom.statusPill.className = `status-pill status-${kind}`;
      dom.statusText.textContent = text;
    }

    function showFatalBanner(title, message) {
      if (!dom.fatalBanner) return;
      dom.fatalTitle.textContent = title;
      dom.fatalMessage.textContent = message;
      dom.fatalBanner.classList.remove('hidden');
    }

    function hideFatalBanner() {
      if (dom.fatalBanner) dom.fatalBanner.classList.add('hidden');
    }

    function showToast(message, type = 'success') {
      if (!dom.toastContainer) return;
      const el = document.createElement('div');
      el.className = `toast toast-${type}`;
      el.innerHTML = `<span>${escapeHtml(message)}</span>`;
      dom.toastContainer.appendChild(el);
      setTimeout(() => {
        el.remove();
      }, 3400);
    }

    function syncWelcomeThemeLabel() {
      const label = document.getElementById('welcome-theme-label');
      if (label) {
        label.textContent = state.theme === 'light' ? 'Dark mode' : 'Light mode';
      }
    }

    function setTheme(theme) {
      const next = theme === 'light' ? 'light' : 'dark';
      state.theme = next;
      document.documentElement.setAttribute('data-theme', next);
      const meta = document.getElementById('meta-theme-color');
      if (meta) meta.setAttribute('content', next === 'light' ? '#F6F5F1' : '#111315');
      safeStorageSet(localStorage, STORAGE_KEYS.THEME, next);
      syncWelcomeThemeLabel();
    }

    function getUserCategories(userId, includeArchived = true) {
      return state.snapshot.categories
        .filter((c) => c.userId === userId && (includeArchived || !c.isArchived))
        .sort((a, b) => a.name.localeCompare(b.name));
    }

    function getCategoriesMap(userId = null) {
      const map = new Map();
      for (const c of state.snapshot.categories) {
        if (!userId || c.userId === userId) {
          map.set(c.id, c);
        }
      }
      return map;
    }

    function getActiveUserDisplayName(userId) {
      const found = state.snapshot.users.find((u) => u.id === userId);
      return found ? found.name : userId === 'centein' ? 'Centein' : 'Ali';
    }

    function persistSessionPeriod() {
      safeStorageSet(sessionStorage, STORAGE_KEYS.SESSION_YEAR, String(state.selectedYear));
      safeStorageSet(sessionStorage, STORAGE_KEYS.SESSION_MONTH, String(state.selectedMonth));
    }

    function selectPeriod(year, month) {
      if (Number.isInteger(year) && year >= MIN_YEAR && year <= MAX_YEAR) {
        state.selectedYear = year;
      }
      if (Number.isInteger(month) && month >= 1 && month <= 12) {
        state.selectedMonth = month;
      }
      persistSessionPeriod();
      renderApp();
    }

    function selectProfile(profile) {
      if (profile === 'welcome') {
        state.activeProfile = 'welcome';
        renderApp();
        return;
      }
      if (profile === 'ali' || profile === 'centein') {
        state.activeProfile = profile;
        state.selectedIndividualUserId = profile;
        safeStorageSet(localStorage, STORAGE_KEYS.LAST_PROFILE, profile);
        safeStorageSet(localStorage, STORAGE_KEYS.LAST_INDIVIDUAL, profile);
        if (state.activeView === 'combined') {
          state.activeView = 'overview';
        }
      } else if (profile === 'combined') {
        state.activeProfile = 'combined';
        state.activeView = 'combined';
        safeStorageSet(localStorage, STORAGE_KEYS.LAST_PROFILE, 'combined');
      }
      renderApp();
    }

    function selectNav(view) {
      if (view === 'combined') {
        state.activeProfile = 'combined';
        state.activeView = 'combined';
        safeStorageSet(localStorage, STORAGE_KEYS.LAST_PROFILE, 'combined');
      } else if (view === 'backups') {
        state.activeView = 'backups';
      } else {
        if (state.activeProfile === 'combined' || state.activeProfile === 'welcome') {
          state.activeProfile = state.selectedIndividualUserId;
          safeStorageSet(localStorage, STORAGE_KEYS.LAST_PROFILE, state.activeProfile);
        }
        state.activeView = view;
      }
      renderApp();
    }

    async function refreshFromDatabase() {
      const snapshot = await dataAccess.getAllData();
      state.snapshot = snapshot;
      state.dbReady = true;
      hideFatalBanner();
      renderApp();
    }

    async function runCloudSync({ silent = false } = {}) {
      if (!cloudSync || !cloudSync.isConfigured() || !state.dbReady) return null;
      setStorageStatus('saving', 'Syncing...');
      try {
        const result = await cloudSync.syncNow();
        if (result && result.changedLocal) {
          state.snapshot = await dataAccess.getAllData();
          if (!state.incomeDirty) {
            renderApp();
          } else {
            renderPeriodSelector();
          }
        }
        setStorageStatus('saved', 'Saved & synced');
        return result;
      } catch (err) {
        setStorageStatus('error', 'Saved locally (Sync failed)');
        if (!silent) {
          showToast(err.message || 'Cloud sync failed.', 'error');
        }
        return null;
      }
    }

    function triggerBackgroundSync() {
      if (!cloudSync || !cloudSync.isConfigured()) return;
      cloudSync.scheduleSync({
        onStart: () => setStorageStatus('saving', 'Syncing...'),
        onSuccess: async (result) => {
          if (result && result.changedLocal) {
            state.snapshot = await dataAccess.getAllData();
            if (!state.incomeDirty) {
              renderApp();
            } else {
              renderPeriodSelector();
            }
          }
          setStorageStatus('saved', 'Saved & synced');
        },
        onError: () => {
          setStorageStatus('error', 'Saved locally (Sync failed)');
        }
      });
    }

    /* ======================================================================
       RENDERING: SHELL, WELCOME, PERIOD SELECTOR
       ====================================================================== */
    function renderWelcomeCardsMeta() {
      const aliMonths = computeYearMonthSummaries({
        userId: 'ali',
        year: state.selectedYear,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const centeinMonths = computeYearMonthSummaries({
        userId: 'centein',
        year: state.selectedYear,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const aliAgg = aggregateMonthSummaries(aliMonths);
      const centeinAgg = aggregateMonthSummaries(centeinMonths);

      const aliMetaEl = document.getElementById('welcome-meta-ali');
      const centeinMetaEl = document.getElementById('welcome-meta-centein');
      const combinedMetaEl = document.getElementById('welcome-meta-combined');
      const ledgerYearEl = document.getElementById('welcome-ledger-year');

      if (ledgerYearEl) {
        ledgerYearEl.textContent = `${state.selectedYear} · Asia/Manila`;
      }
      syncWelcomeThemeLabel();

      if (aliMetaEl) {
        aliMetaEl.textContent =
          aliAgg.provisionalMonthCount > 0
            ? `${state.selectedYear}: ${aliAgg.completeCount} complete, ${aliAgg.incompleteCount} in progress`
            : 'Personal categories, monthly income, and expense ledger';
      }
      if (centeinMetaEl) {
        centeinMetaEl.textContent =
          centeinAgg.provisionalMonthCount > 0
            ? `${state.selectedYear}: ${centeinAgg.completeCount} complete, ${centeinAgg.incompleteCount} in progress`
            : 'Independent categories, monthly income, and savings history';
      }
      if (combinedMetaEl) {
        const combAgg = aggregateCombinedSummaries(
          computeCombinedYearSummaries({
            year: state.selectedYear,
            monthlyRecords: state.snapshot.monthlyRecords,
            expenses: state.snapshot.expenses
          })
        );
        combinedMetaEl.textContent =
          combAgg.completeCount > 0
            ? `${state.selectedYear} finalized savings (${combAgg.completeCount} complete mo.): ${formatCentavos(combAgg.completeCombinedSavingsCentavos)}`
            : 'Household savings summed cleanly across both partners';
      }
    }

    function renderHeaderAndNav() {
      document.querySelectorAll('[data-switch-profile]').forEach((btn) => {
        const target = btn.getAttribute('data-switch-profile');
        btn.classList.toggle('active', state.activeProfile === target);
      });

      document.querySelectorAll('[data-nav]').forEach((btn) => {
        const target = btn.getAttribute('data-nav');
        btn.classList.toggle('active', state.activeView === target);
      });

      if (dom.headerPeriodPill) {
        const profileName =
          state.activeProfile === 'combined'
            ? 'Combined'
            : getActiveUserDisplayName(state.selectedIndividualUserId);
        dom.headerPeriodPill.textContent = `${profileName} · ${MONTH_SHORT[state.selectedMonth - 1]} ${state.selectedYear}`;
      }
    }

    function renderPeriodSelector() {
      if (!dom.periodBar) return;
      const showPeriodBar = state.activeView !== 'backups';
      dom.periodBar.classList.toggle('hidden', !showPeriodBar);
      if (!showPeriodBar) return;

      const availableYears = getAvailableYears(
        state.snapshot.monthlyRecords,
        state.snapshot.expenses,
        manilaNow.year,
        state.selectedYear
      );

      dom.yearSelect.innerHTML = availableYears
        .map((y) => `<option value="${y}" ${y === state.selectedYear ? 'selected' : ''}>${y}</option>`)
        .join('');

      let monthSummaries;
      if (state.activeView === 'combined' || state.activeProfile === 'combined') {
        monthSummaries = computeCombinedYearSummaries({
          year: state.selectedYear,
          monthlyRecords: state.snapshot.monthlyRecords,
          expenses: state.snapshot.expenses
        });
      } else {
        monthSummaries = computeYearMonthSummaries({
          userId: state.selectedIndividualUserId,
          year: state.selectedYear,
          monthlyRecords: state.snapshot.monthlyRecords,
          expenses: state.snapshot.expenses
        });
      }

      dom.monthStrip.innerHTML = monthSummaries
        .map((m) => {
          const isActive = m.month === state.selectedMonth;
          const dotClass =
            m.status === 'complete'
              ? 'dot-complete'
              : m.status === 'incomplete' || m.status === 'partial'
              ? 'dot-incomplete'
              : 'dot-unrecorded';
          const statusTitle =
            m.status === 'complete'
              ? 'Complete'
              : m.status === 'partial'
              ? 'Partial / Provisional'
              : m.status === 'incomplete'
              ? 'Incomplete'
              : 'Unrecorded';
          return `
            <button
              type="button"
              class="month-btn ${isActive ? 'active' : ''}"
              data-select-month="${m.month}"
              role="tab"
              aria-selected="${isActive ? 'true' : 'false'}"
              aria-label="${m.monthName} ${state.selectedYear} (${statusTitle})"
              title="${m.monthName} ${state.selectedYear}: ${statusTitle}"
            >
              <span>${m.monthShort}</span>
              <span class="month-dot ${dotClass}" aria-hidden="true"></span>
            </button>
          `;
        })
        .join('');

      dom.monthStrip.querySelectorAll('[data-select-month]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const m = Number(btn.getAttribute('data-select-month'));
          selectPeriod(state.selectedYear, m);
        });
      });
    }

    function renderStatusBadge(status) {
      if (status === 'complete') {
        return '<span class="badge badge-complete">Complete</span>';
      }
      if (status === 'partial') {
        return '<span class="badge badge-partial">Partial / Provisional</span>';
      }
      if (status === 'incomplete') {
        return '<span class="badge badge-incomplete">Incomplete</span>';
      }
      return '<span class="badge badge-unrecorded">Unrecorded</span>';
    }

    function renderApp() {
      if (state.activeProfile === 'welcome') {
        dom.welcomeView.classList.remove('hidden');
        dom.appShell.classList.add('hidden');
        renderWelcomeCardsMeta();
        return;
      }

      dom.welcomeView.classList.add('hidden');
      dom.appShell.classList.remove('hidden');
      renderHeaderAndNav();
      renderPeriodSelector();

      if (state.activeView === 'overview') renderOverviewView();
      else if (state.activeView === 'expenses') renderExpensesView();
      else if (state.activeView === 'savings') renderSavingsView();
      else if (state.activeView === 'annual') renderAnnualView();
      else if (state.activeView === 'combined') renderCombinedView();
      else if (state.activeView === 'backups') renderBackupsView();
    }

    /* ======================================================================
       VIEW 1: PERSONAL OVERVIEW
       ====================================================================== */
    function renderOverviewView() {
      const userId = state.selectedIndividualUserId;
      const userName = getActiveUserDisplayName(userId);
      const year = state.selectedYear;
      const month = state.selectedMonth;
      const categoriesMap = getCategoriesMap(userId);

      const yearSummaries = computeYearMonthSummaries({
        userId,
        year,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const currentSummary = yearSummaries[month - 1];
      const allYearAggregate = aggregateMonthSummaries(yearSummaries);
      const breakdown = computeCategoryBreakdown(currentSummary.expenses, categoriesMap);
      const health = insightsMod.computeMonthlyHealth(currentSummary);
      const insightsList = insightsMod.generateMonthlyInsights({
        currentSummary,
        yearSummaries,
        allYearAggregate,
        categoriesMap,
        allExpenses: state.snapshot.expenses,
        userId
      });

      const incomeDisplayVal = currentSummary.hasMonthlyRecord
        ? centavosToInputValue(currentSummary.incomeCentavos)
        : '';

      const spentPct = currentSummary.spentPercent;
      const clampedBar = spentPct === null ? 0 : Math.min(100, Math.max(0, spentPct));
      const barTone =
        spentPct === null ? '' : spentPct > 100 ? 'is-negative' : spentPct >= 80 ? 'is-warning' : '';

      const sortedExpenses = [...currentSummary.expenses].sort((a, b) =>
        b.expenseDate.localeCompare(a.expenseDate)
      );
      const recentExpenses = sortedExpenses.slice(0, 6);

      const completeToggleLabel = currentSummary.isComplete ? 'Reopen Month' : 'Mark Month Complete';
      const completeToggleClass = currentSummary.isComplete ? 'btn-secondary' : 'btn-positive';

      const savingsValueClass =
        currentSummary.monthlySavingsCentavos > 0
          ? 'is-positive'
          : currentSummary.monthlySavingsCentavos < 0
          ? 'is-negative'
          : '';

      const savingsHighlightClass =
        currentSummary.monthlySavingsCentavos > 0
          ? 'is-highlighted-positive'
          : currentSummary.monthlySavingsCentavos < 0
          ? 'is-highlighted-negative'
          : 'is-highlighted';

      dom.mainContent.innerHTML = `
        <header class="view-header">
          <div class="view-title-block">
            <span class="view-context">${escapeHtml(userName)} &middot; Personal workspace</span>
            <h1 class="view-title">
              <span>${currentSummary.monthName} ${year}</span>
              ${renderStatusBadge(currentSummary.status)}
            </h1>
            <p class="view-subtitle">
              Mark a month complete only after all income and expenses for the period are entered.
            </p>
          </div>
          <div class="view-actions">
            <button type="button" class="btn btn-primary" id="overview-add-expense-btn">
              ${iconSvg('plus', 15)}
              <span>Add Expense</span>
            </button>
            <button type="button" class="btn ${completeToggleClass}" id="toggle-month-complete-btn">
              ${completeToggleLabel}
            </button>
          </div>
        </header>

        <!-- Four-Column Hairline Ledger Summary -->
        <section class="kpi-strip" aria-label="Monthly financial summary">
          <article class="kpi-cell">
            <div class="kpi-label-row">
              <label for="monthly-income-input" class="kpi-label">Monthly Income</label>
            </div>
            <div class="income-input-wrap" id="income-input-wrap">
              <span class="currency-prefix" aria-hidden="true">&#8369;</span>
              <input
                id="monthly-income-input"
                class="income-input"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                placeholder="0.00"
                value="${escapeHtml(incomeDisplayVal)}"
                aria-describedby="income-inline-feedback"
              >
            </div>
            <div class="inline-feedback kpi-meta" id="income-inline-feedback">
              ${currentSummary.hasMonthlyRecord ? `Saved: ${escapeHtml(formatCentavos(currentSummary.incomeCentavos))}` : 'Enter monthly income (autosaves locally)'}
            </div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Total Expenses</span>
            </div>
            <div class="kpi-value" id="kpi-total-expenses">${escapeHtml(formatCentavos(currentSummary.totalExpensesCentavos))}</div>
            <div class="kpi-meta">${currentSummary.expenseCount} transaction${currentSummary.expenseCount === 1 ? '' : 's'} in ${currentSummary.monthShort} ${year}</div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Remaining Balance</span>
              ${currentSummary.isShortfall ? '<span class="badge badge-negative">Shortfall</span>' : ''}
            </div>
            <div class="kpi-value ${savingsValueClass}" id="kpi-remaining-balance">
              ${escapeHtml(formatCentavos(currentSummary.remainingBalanceCentavos))}
            </div>
            <div class="kpi-meta" id="kpi-remaining-meta">
              ${currentSummary.isShortfall ? 'Expenses exceed recorded income' : 'Monthly income minus expenses'}
            </div>
          </article>

          <article class="kpi-cell ${savingsHighlightClass}" id="kpi-savings-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Monthly Savings</span>
              <span class="badge ${currentSummary.savingsRate !== null && currentSummary.savingsRate >= 20 ? 'badge-complete' : 'badge-unrecorded'}" id="kpi-savings-rate-badge">
                ${currentSummary.savingsRate === null ? 'Rate N/A' : `${currentSummary.savingsRate.toFixed(1)}%`}
              </span>
            </div>
            <div class="kpi-value ${savingsValueClass}" id="kpi-monthly-savings">
              ${escapeHtml(formatCentavos(currentSummary.monthlySavingsCentavos))}
            </div>
            <div class="kpi-meta" id="kpi-savings-meta">
              ${currentSummary.status === 'complete' ? 'Finalized monthly savings' : currentSummary.hasActivity ? 'Provisional (month incomplete)' : 'No entries recorded yet'}
            </div>
          </article>
        </section>

        <!-- Budget Progress & Health Indicator -->
        <section class="health-row">
          <article class="surface-panel card-padded">
            <div class="section-header-row" style="margin-bottom:6px">
              <div>
                <h2 class="section-title">Monthly Budget Progress</h2>
                <p class="section-caption" id="budget-progress-caption">
                  ${
                    spentPct === null
                      ? 'Record monthly income above ₱0.00 to track budget usage.'
                      : `${spentPct.toFixed(1)}% of recorded income spent · ${Math.max(0, 100 - spentPct).toFixed(1)}% remaining`
                  }
                </p>
              </div>
            </div>
            <div class="progress-track" aria-hidden="true">
              <div class="progress-fill ${barTone}" id="budget-progress-fill" style="width:${clampedBar.toFixed(1)}%"></div>
            </div>
            <div class="progress-stats" id="budget-progress-stats">
              <span>Income: <strong>${escapeHtml(formatCentavos(currentSummary.incomeCentavos))}</strong></span>
              <span>Expenses: <strong>${escapeHtml(formatCentavos(currentSummary.totalExpensesCentavos))}</strong></span>
            </div>
          </article>

          <article class="surface-panel card-padded health-card level-${escapeHtml(health.level)}" id="health-status-card">
            <div class="section-header-row" style="margin-bottom:8px">
              <h2 class="section-title">Monthly Health Indicator</h2>
              <span class="badge ${health.badgeClass}" id="health-badge">${escapeHtml(health.label)}</span>
            </div>
            <p class="section-caption" id="health-criteria">${escapeHtml(health.criteria)}</p>
            <p class="form-hint" style="margin-top:8px">${escapeHtml(health.disclaimer)}</p>
          </article>
        </section>

        <!-- Main Two Column Content -->
        <section class="two-col-grid">
          <article class="surface-panel card-padded">
            <div class="section-header-row">
              <div>
                <h2 class="section-title">${currentSummary.monthName} Expenses</h2>
                <p class="section-caption">${sortedExpenses.length} transaction${sortedExpenses.length === 1 ? '' : 's'} recorded in ${currentSummary.monthShort} ${year}</p>
              </div>
              <button type="button" class="text-link" id="overview-manage-expenses-btn">View all transactions &rarr;</button>
            </div>

            ${
              recentExpenses.length === 0
                ? `
                  <div class="empty-state">
                    <h3>No expenses recorded for ${currentSummary.monthName} ${year}</h3>
                    <p>Add an expense entry to start tracking spending and monthly net savings.</p>
                    <button type="button" class="btn btn-primary btn-sm" id="empty-add-expense-btn">
                      ${iconSvg('plus', 14)}
                      <span>Add Expense</span>
                    </button>
                  </div>
                `
                : renderExpenseTable(recentExpenses, categoriesMap, { compact: true })
            }
          </article>

          <div class="stack-column">
            <article class="surface-panel card-padded">
              <div class="section-header-row">
                <div>
                  <h2 class="section-title">Category Breakdown</h2>
                  <p class="section-caption">Spending share across categories</p>
                </div>
                <button type="button" class="btn btn-ghost btn-xs" id="overview-manage-cats-btn">Categories</button>
              </div>
              <div id="overview-category-chart"></div>
            </article>

            <article class="surface-panel card-padded">
              <div class="section-header-row">
                <div>
                  <h2 class="section-title">Financial Insights</h2>
                  <p class="section-caption">Derived from your saved local records</p>
                </div>
                <button type="button" class="btn btn-ghost btn-xs" id="toggle-503020-btn">
                  ${state.show503020Guide ? 'Hide 50/30/20' : '50/30/20 Guide'}
                </button>
              </div>
              <div class="insights-list" id="overview-insights-list">
                ${insightsList
                  .map(
                    (ins) => `
                      <div class="insight-item tone-${ins.tone}">
                        <span class="insight-title">${escapeHtml(ins.title)}</span>
                        <span class="insight-detail">${escapeHtml(ins.detail)}</span>
                      </div>
                    `
                  )
                  .join('')}
              </div>
              ${
                state.show503020Guide
                  ? `
                    <div class="rule-50-30-20">
                      <strong>Optional 50 / 30 / 20 Reference Guideline</strong>
                      <div class="rule-bar" aria-hidden="true">
                        <span class="rule-seg-needs"></span>
                        <span class="rule-seg-wants"></span>
                        <span class="rule-seg-savings"></span>
                      </div>
                      <p class="form-hint">
                        50% Needs · 30% Wants · 20% Savings (optional benchmark).
                        ${
                          currentSummary.savingsRate !== null
                            ? `Your current month's savings rate is ${currentSummary.savingsRate.toFixed(1)}%.`
                            : 'Record monthly income to compare your savings rate.'
                        }
                      </p>
                    </div>
                  `
                  : ''
              }
            </article>
          </div>
        </section>
      `;

      chartsMod.renderCategoryBreakdownChart(document.getElementById('overview-category-chart'), breakdown);
      bindOverviewEvents(userId, year, month, currentSummary);
    }

    function bindOverviewEvents(userId, year, month, currentSummary) {
      const addBtn = document.getElementById('overview-add-expense-btn');
      if (addBtn) addBtn.addEventListener('click', () => openExpenseModal(null));

      const emptyAddBtn = document.getElementById('empty-add-expense-btn');
      if (emptyAddBtn) emptyAddBtn.addEventListener('click', () => openExpenseModal(null));

      const manageExpBtn = document.getElementById('overview-manage-expenses-btn');
      if (manageExpBtn) manageExpBtn.addEventListener('click', () => selectNav('expenses'));

      const manageCatsBtn = document.getElementById('overview-manage-cats-btn');
      if (manageCatsBtn) manageCatsBtn.addEventListener('click', () => openCategoryManagerModal(userId));

      const guideBtn = document.getElementById('toggle-503020-btn');
      if (guideBtn) {
        guideBtn.addEventListener('click', () => {
          state.show503020Guide = !state.show503020Guide;
          renderOverviewView();
        });
      }

      const toggleCompleteBtn = document.getElementById('toggle-month-complete-btn');
      if (toggleCompleteBtn) {
        toggleCompleteBtn.addEventListener('click', async () => {
          toggleCompleteBtn.disabled = true;
          setStorageStatus('saving', 'Saving...');
          try {
            const nextComplete = !currentSummary.isComplete;
            await dataAccess.setMonthCompleteStatus(userId, year, month, nextComplete);
            state.snapshot = await dataAccess.getAllData();
            setStorageStatus('saved', 'Saved on this device');
            triggerBackgroundSync();
            showToast(
              nextComplete
                ? `${currentSummary.monthName} ${year} marked Complete.`
                : `${currentSummary.monthName} ${year} reopened as Incomplete.`,
              'success'
            );
            renderApp();
          } catch (err) {
            setStorageStatus('error', 'Save failed');
            showToast(err.message || 'Could not update month status.', 'error');
            toggleCompleteBtn.disabled = false;
          }
        });
      }

      bindExpenseRowActions();
      bindIncomeAutosaveInput(userId, year, month);
    }

    /**
     * Binds live validation + debounced/blur autosave on the monthly income field
     * while preserving cursor focus and updating summary figures immediately after commit.
     */
    function bindIncomeAutosaveInput(userId, year, month) {
      const input = document.getElementById('monthly-income-input');
      const wrap = document.getElementById('income-input-wrap');
      const feedback = document.getElementById('income-inline-feedback');
      if (!input || !wrap || !feedback) return;

      const commitIncome = async (rawText) => {
        const parsed = parsePesoToCentavos(rawText, { allowZero: true });
        if (!parsed.ok) {
          wrap.classList.add('has-error');
          feedback.className = 'inline-feedback error';
          feedback.textContent = parsed.error;
          return;
        }

        const seq = ++state.incomeWriteSeq;
        state.incomeDirty = false;
        wrap.classList.remove('has-error');
        setStorageStatus('saving', 'Saving...');
        feedback.className = 'inline-feedback kpi-meta';
        feedback.textContent = 'Saving to IndexedDB...';

        try {
          const savedRecord = await dataAccess.upsertMonthlyIncome(userId, year, month, rawText);
          const freshSnapshot = await dataAccess.getAllData();
          state.snapshot = freshSnapshot;

          // Ignore UI feedback overwrite if a newer edit occurred while waiting
          if (seq !== state.incomeWriteSeq) return;

          setStorageStatus('saved', 'Saved on this device');
          triggerBackgroundSync();

          if (
            state.activeView === 'overview' &&
            state.selectedIndividualUserId === userId &&
            state.selectedYear === year &&
            state.selectedMonth === month
          ) {
            feedback.className = 'inline-feedback success';
            feedback.textContent = `Saved: ${formatCentavos(savedRecord.incomeCentavos)}`;
            updateOverviewLiveCalculations(userId, year, month);
            renderPeriodSelector();
          } else {
            renderApp();
          }
        } catch (err) {
          if (seq !== state.incomeWriteSeq) return;
          setStorageStatus('error', 'Save failed');
          wrap.classList.add('has-error');
          feedback.className = 'inline-feedback error';
          feedback.textContent = err.message || 'Failed to save to local database.';
          showToast(err.message || 'Failed to save monthly income.', 'error');
        }
      };

      input.addEventListener('input', () => {
        state.incomeDirty = true;
        if (state.incomeDebounceTimer) clearTimeout(state.incomeDebounceTimer);

        const raw = input.value;
        const parsed = parsePesoToCentavos(raw, { allowZero: true });
        if (!parsed.ok) {
          wrap.classList.add('has-error');
          feedback.className = 'inline-feedback error';
          feedback.textContent = parsed.error;
          return;
        }

        wrap.classList.remove('has-error');
        feedback.className = 'inline-feedback kpi-meta';
        feedback.textContent = 'Pending autosave...';

        state.incomeDebounceTimer = setTimeout(() => {
          commitIncome(input.value);
        }, 420);
      });

      input.addEventListener('blur', () => {
        if (state.incomeDebounceTimer) {
          clearTimeout(state.incomeDebounceTimer);
          state.incomeDebounceTimer = null;
        }
        if (state.incomeDirty) {
          commitIncome(input.value);
        }
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (state.incomeDebounceTimer) {
            clearTimeout(state.incomeDebounceTimer);
            state.incomeDebounceTimer = null;
          }
          commitIncome(input.value);
          input.blur();
        }
      });
    }

    function updateOverviewLiveCalculations(userId, year, month) {
      const yearSummaries = computeYearMonthSummaries({
        userId,
        year,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const currentSummary = yearSummaries[month - 1];
      const allYearAggregate = aggregateMonthSummaries(yearSummaries);
      const categoriesMap = getCategoriesMap(userId);
      const health = insightsMod.computeMonthlyHealth(currentSummary);
      const insightsList = insightsMod.generateMonthlyInsights({
        currentSummary,
        yearSummaries,
        allYearAggregate,
        categoriesMap,
        allExpenses: state.snapshot.expenses,
        userId
      });

      const savingsClass =
        currentSummary.monthlySavingsCentavos > 0
          ? 'is-positive'
          : currentSummary.monthlySavingsCentavos < 0
          ? 'is-negative'
          : '';

      const remEl = document.getElementById('kpi-remaining-balance');
      const remMetaEl = document.getElementById('kpi-remaining-meta');
      const savCell = document.getElementById('kpi-savings-cell');
      const savEl = document.getElementById('kpi-monthly-savings');
      const savRateEl = document.getElementById('kpi-savings-rate-badge');
      const savMetaEl = document.getElementById('kpi-savings-meta');

      if (savCell) {
        const hl =
          currentSummary.monthlySavingsCentavos > 0
            ? 'is-highlighted-positive'
            : currentSummary.monthlySavingsCentavos < 0
            ? 'is-highlighted-negative'
            : 'is-highlighted';
        savCell.className = `kpi-cell ${hl}`;
      }
      if (remEl) {
        remEl.textContent = formatCentavos(currentSummary.remainingBalanceCentavos);
        remEl.className = `kpi-value ${savingsClass}`;
      }
      if (remMetaEl) {
        remMetaEl.textContent = currentSummary.isShortfall
          ? 'Expenses exceed recorded income'
          : 'Monthly income minus expenses';
      }
      if (savEl) {
        savEl.textContent = formatCentavos(currentSummary.monthlySavingsCentavos);
        savEl.className = `kpi-value ${savingsClass}`;
      }
      if (savRateEl) {
        savRateEl.textContent =
          currentSummary.savingsRate === null ? 'Rate N/A' : `${currentSummary.savingsRate.toFixed(1)}%`;
        savRateEl.className = `badge ${
          currentSummary.savingsRate !== null && currentSummary.savingsRate >= 20
            ? 'badge-complete'
            : 'badge-unrecorded'
        }`;
      }
      if (savMetaEl) {
        savMetaEl.textContent =
          currentSummary.status === 'complete'
            ? 'Finalized monthly savings'
            : 'Provisional (month incomplete)';
      }

      const spentPct = currentSummary.spentPercent;
      const clampedBar = spentPct === null ? 0 : Math.min(100, Math.max(0, spentPct));
      const barTone =
        spentPct === null ? '' : spentPct > 100 ? 'is-negative' : spentPct >= 80 ? 'is-warning' : '';
      const capEl = document.getElementById('budget-progress-caption');
      const fillEl = document.getElementById('budget-progress-fill');
      const statsEl = document.getElementById('budget-progress-stats');
      if (capEl) {
        capEl.textContent =
          spentPct === null
            ? 'Record monthly income above ₱0.00 to track budget usage.'
            : `${spentPct.toFixed(1)}% of recorded income spent · ${Math.max(0, 100 - spentPct).toFixed(1)}% remaining`;
      }
      if (fillEl) {
        fillEl.className = `progress-fill ${barTone}`;
        fillEl.style.width = `${clampedBar.toFixed(1)}%`;
      }
      if (statsEl) {
        statsEl.innerHTML = `<span>Income: <strong>${escapeHtml(formatCentavos(currentSummary.incomeCentavos))}</strong></span><span>Expenses: <strong>${escapeHtml(formatCentavos(currentSummary.totalExpensesCentavos))}</strong></span>`;
      }

      const healthCard = document.getElementById('health-status-card');
      const healthBadge = document.getElementById('health-badge');
      const healthCrit = document.getElementById('health-criteria');
      if (healthCard) {
        healthCard.className = `surface-panel card-padded health-card level-${health.level}`;
      }
      if (healthBadge) {
        healthBadge.className = `badge ${health.badgeClass}`;
        healthBadge.textContent = health.label;
      }
      if (healthCrit) healthCrit.textContent = health.criteria;

      const insightsContainer = document.getElementById('overview-insights-list');
      if (insightsContainer) {
        insightsContainer.innerHTML = insightsList
          .map(
            (ins) => `
              <div class="insight-item tone-${ins.tone}">
                <span class="insight-title">${escapeHtml(ins.title)}</span>
                <span class="insight-detail">${escapeHtml(ins.detail)}</span>
              </div>
            `
          )
          .join('');
      }
    }

    function renderExpenseTable(expenses, categoriesMap, options = {}) {
      const { amountBeforeDate = false } = options;
      return `
        <div class="table-wrap desktop-expense-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Description</th>
                ${amountBeforeDate ? '<th class="num">Amount</th><th>Date</th>' : '<th>Date</th><th class="num">Amount</th>'}
                <th class="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${expenses
                .map((exp) => {
                  const cat = categoriesMap.get(exp.categoryId);
                  const catName = cat ? cat.name : 'Uncategorized';
                  const amountCell = `<td class="num"><strong>${escapeHtml(formatCentavos(exp.amountCentavos))}</strong></td>`;
                  const dateCell = `<td>${escapeHtml(formatShortDate(exp.expenseDate))}</td>`;
                  return `
                    <tr>
                      <td><span class="category-chip ${cat && cat.isArchived ? 'is-archived' : ''}">${escapeHtml(catName)}</span></td>
                      <td>${escapeHtml(exp.description || '—')}</td>
                      ${amountBeforeDate ? amountCell + dateCell : dateCell + amountCell}
                      <td class="num">
                        <div class="row-actions">
                          <button type="button" class="row-icon-btn" data-edit-expense="${escapeHtml(exp.id)}" aria-label="Edit expense" title="Edit">${iconSvg('pencil', 14)}</button>
                          <button type="button" class="row-icon-btn is-danger" data-delete-expense="${escapeHtml(exp.id)}" aria-label="Delete expense" title="Delete">${iconSvg('trash-2', 14)}</button>
                        </div>
                      </td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
        <div class="mobile-expense-list">
          ${expenses.map((exp) => renderMobileExpenseCard(exp, categoriesMap)).join('')}
        </div>
      `;
    }

    function renderMobileExpenseCard(exp, categoriesMap) {
      const cat = categoriesMap.get(exp.categoryId);
      const catName = cat ? cat.name : 'Uncategorized';
      return `
        <div class="mobile-expense-card">
          <div class="mobile-expense-top">
            <span class="category-chip ${cat && cat.isArchived ? 'is-archived' : ''}">${escapeHtml(catName)}</span>
            <span class="mobile-expense-amount">${escapeHtml(formatCentavos(exp.amountCentavos))}</span>
          </div>
          <div class="mobile-expense-desc">${escapeHtml(exp.description || 'No description')}</div>
          <div class="mobile-expense-bottom">
            <span>${escapeHtml(formatFullDate(exp.expenseDate))}</span>
            <div class="row-actions">
              <button type="button" class="btn btn-secondary btn-xs" data-edit-expense="${escapeHtml(exp.id)}">Edit</button>
              <button type="button" class="btn btn-danger btn-xs" data-delete-expense="${escapeHtml(exp.id)}">Delete</button>
            </div>
          </div>
        </div>
      `;
    }

    function bindExpenseRowActions() {
      document.querySelectorAll('[data-edit-expense]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-edit-expense');
          const exp = state.snapshot.expenses.find((e) => e.id === id);
          if (exp) openExpenseModal(exp);
        });
      });

      document.querySelectorAll('[data-delete-expense]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-delete-expense');
          const exp = state.snapshot.expenses.find((e) => e.id === id);
          if (exp) openDeleteExpenseModal(exp);
        });
      });
    }

    /* ======================================================================
       VIEW 2: MONTHLY EXPENSES
       ====================================================================== */
    function renderExpensesView() {
      const userId = state.selectedIndividualUserId;
      const userName = getActiveUserDisplayName(userId);
      const year = state.selectedYear;
      const month = state.selectedMonth;
      const categoriesMap = getCategoriesMap(userId);
      const userCategories = getUserCategories(userId, true);

      const summary = computeMonthSummary({
        userId,
        year,
        month,
        monthlyRecord: state.snapshot.monthlyRecords.find((r) => r.userId === userId && r.year === year && r.month === month) || null,
        expenses: state.snapshot.expenses
      });

      const allMonthExpenses = [...summary.expenses].sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));
      const fullBreakdown = computeCategoryBreakdown(allMonthExpenses, categoriesMap);

      const q = state.expenseSearchQuery.trim().toLowerCase();
      const filteredExpenses = allMonthExpenses.filter((exp) => {
        if (state.expenseCategoryFilter !== 'all' && exp.categoryId !== state.expenseCategoryFilter) {
          return false;
        }
        if (q) {
          const catName = (categoriesMap.get(exp.categoryId)?.name || '').toLowerCase();
          const desc = (exp.description || '').toLowerCase();
          if (!catName.includes(q) && !desc.includes(q)) return false;
        }
        return true;
      });

      dom.mainContent.innerHTML = `
        <header class="view-header">
          <div class="view-title-block">
            <span class="view-context">${escapeHtml(userName)} &middot; Expense ledger</span>
            <h1 class="view-title">
              <span>${summary.monthName} ${year}</span>
              ${renderStatusBadge(summary.status)}
            </h1>
            <p class="view-subtitle">
              Additions, edits, and deletions save directly to IndexedDB and recalculate your monthly balance.
            </p>
          </div>
          <div class="view-actions">
            <button type="button" class="btn btn-primary" id="exp-view-add-btn">
              ${iconSvg('plus', 15)}
              <span>Add Expense</span>
            </button>
            <button type="button" class="btn btn-secondary" id="exp-manage-cats-btn">Categories (${userCategories.filter((c) => !c.isArchived).length})</button>
            <button type="button" class="btn btn-secondary" id="exp-toggle-calendar-btn">
              ${iconSvg('calendar', 14)}
              <span>${state.showExpenseCalendar ? 'Hide Calendar' : 'Calendar'}</span>
            </button>
            <button type="button" class="btn btn-ghost" id="exp-export-csv-btn">Export CSV</button>
          </div>
        </header>

        ${state.showExpenseCalendar ? renderExpenseCalendarCard(year, month, allMonthExpenses) : ''}

        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">Transactions (${filteredExpenses.length}${filteredExpenses.length !== allMonthExpenses.length ? ` of ${allMonthExpenses.length}` : ''})</h2>
              <p class="section-caption">Total for ${summary.monthShort} ${year}: <strong>${escapeHtml(formatCentavos(summary.totalExpensesCentavos))}</strong> · Remaining balance: <strong>${escapeHtml(formatCentavos(summary.remainingBalanceCentavos))}</strong></p>
            </div>
            <div class="view-actions" style="flex:1 1 auto; justify-content:flex-end">
              <div class="input-with-icon" style="flex:1 1 180px; max-width:240px;">
                ${iconSvg('search', 14)}
                <label for="exp-search-input" class="sr-only">Filter descriptions</label>
                <input id="exp-search-input" class="form-input" style="min-height:36px" type="search" placeholder="Search description..." value="${escapeHtml(state.expenseSearchQuery)}">
              </div>
              <label for="exp-cat-filter" class="sr-only">Filter by category</label>
              <select id="exp-cat-filter" class="form-select" style="flex:1 1 150px; max-width:210px; min-height:36px">
                <option value="all">All categories</option>
                ${userCategories
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.id)}" ${state.expenseCategoryFilter === c.id ? 'selected' : ''}>${escapeHtml(c.name)}${c.isArchived ? ' (Archived)' : ''}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>

          ${
            allMonthExpenses.length === 0
              ? `
                <div class="empty-state">
                  <h3>No expenses recorded for ${summary.monthName} ${year}</h3>
                  <p>Add your first expense to track spending and category distribution for this month.</p>
                  <button type="button" class="btn btn-primary btn-sm" id="exp-empty-add-btn">
                    ${iconSvg('plus', 14)}
                    <span>Add Expense</span>
                  </button>
                </div>
              `
              : filteredExpenses.length === 0
              ? `
                <div class="empty-state">
                  <h3>No matching expenses</h3>
                  <p>Try clearing your search text or selecting "All categories".</p>
                </div>
              `
              : renderExpenseTable(filteredExpenses, categoriesMap, { amountBeforeDate: true })
          }

          <div class="inline-stat-bar">
            <div class="inline-stat">
              <div class="inline-stat-label">Transactions</div>
              <div class="inline-stat-val">${fullBreakdown.transactionCount}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Total Expenses</div>
              <div class="inline-stat-val">${escapeHtml(formatCentavos(fullBreakdown.totalExpensesCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Largest Expense</div>
              <div class="inline-stat-val">
                ${
                  fullBreakdown.largestExpense
                    ? `${escapeHtml(formatCentavos(fullBreakdown.largestExpense.amountCentavos))} (${escapeHtml(categoriesMap.get(fullBreakdown.largestExpense.categoryId)?.name || '')})`
                    : '—'
                }
              </div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Most Frequent Category</div>
              <div class="inline-stat-val">
                ${
                  fullBreakdown.mostFrequentCategory
                    ? `${escapeHtml(fullBreakdown.mostFrequentCategory.name)} (${fullBreakdown.mostFrequentCategory.count}×)`
                    : '—'
                }
              </div>
            </div>
          </div>
        </section>

        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">Expense Distribution by Category</h2>
              <p class="section-caption">Category totals and shares for ${summary.monthName} ${year}</p>
            </div>
          </div>
          <div id="expenses-breakdown-chart"></div>
        </section>
      `;

      chartsMod.renderCategoryBreakdownChart(document.getElementById('expenses-breakdown-chart'), fullBreakdown);

      document.getElementById('exp-view-add-btn')?.addEventListener('click', () => openExpenseModal(null));
      document.getElementById('exp-empty-add-btn')?.addEventListener('click', () => openExpenseModal(null));
      document.getElementById('exp-manage-cats-btn')?.addEventListener('click', () => openCategoryManagerModal(userId));
      document.getElementById('exp-toggle-calendar-btn')?.addEventListener('click', () => {
        state.showExpenseCalendar = !state.showExpenseCalendar;
        renderExpensesView();
      });
      document.getElementById('exp-export-csv-btn')?.addEventListener('click', () => {
        const res = backupRestore.exportMonthlyExpensesCsv({
          userName,
          year,
          month,
          expenses: allMonthExpenses,
          categoriesMap
        });
        showToast(`Exported ${res.rowCount} expense row(s) to ${res.filename}.`, 'success');
      });

      const searchInput = document.getElementById('exp-search-input');
      searchInput?.addEventListener('input', () => {
        const pos = searchInput.selectionStart;
        state.expenseSearchQuery = searchInput.value;
        renderExpensesView();
        const fresh = document.getElementById('exp-search-input');
        if (fresh) {
          fresh.focus();
          if (typeof pos === 'number') fresh.setSelectionRange(pos, pos);
        }
      });

      document.getElementById('exp-cat-filter')?.addEventListener('change', (e) => {
        state.expenseCategoryFilter = e.target.value;
        renderExpensesView();
      });

      bindExpenseRowActions();
    }

    function renderExpenseCalendarCard(year, month, monthExpenses) {
      const firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
      const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const totalsByDay = new Map();
      for (const exp of monthExpenses) {
        const dayNum = Number(exp.expenseDate.split('-')[2]);
        totalsByDay.set(dayNum, (totalsByDay.get(dayNum) || 0) + exp.amountCentavos);
      }

      const cells = [];
      for (let i = 0; i < firstDay; i++) {
        cells.push('<div class="calendar-cell is-empty" aria-hidden="true"></div>');
      }
      for (let d = 1; d <= daysInMonth; d++) {
        const total = totalsByDay.get(d) || 0;
        cells.push(`
          <div class="calendar-cell ${total > 0 ? 'has-spend' : ''}" title="${MONTH_SHORT[month - 1]} ${d}: ${escapeHtml(formatCentavos(total))}">
            <span class="calendar-day-num">${d}</span>
            ${total > 0 ? `<span class="calendar-day-total">${escapeHtml(formatCentavos(total))}</span>` : ''}
          </div>
        `);
      }

      return `
        <section class="surface-panel card-padded">
          <div class="section-header-row" style="margin-bottom:6px">
            <div>
              <h2 class="section-title">${MONTH_NAMES[month - 1]} ${year} Spending Calendar</h2>
              <p class="section-caption">Daily expense totals by actual transaction date</p>
            </div>
          </div>
          <div class="calendar-grid">
            <div class="calendar-weekday">Sun</div>
            <div class="calendar-weekday">Mon</div>
            <div class="calendar-weekday">Tue</div>
            <div class="calendar-weekday">Wed</div>
            <div class="calendar-weekday">Thu</div>
            <div class="calendar-weekday">Fri</div>
            <div class="calendar-weekday">Sat</div>
            ${cells.join('')}
          </div>
        </section>
      `;
    }

    /* ======================================================================
       VIEW 3: SAVINGS TRACKER (5 FILTER MODES + COMPLETENESS RULES)
       ====================================================================== */
    function renderSavingsView() {
      const userId = state.selectedIndividualUserId;
      const userName = getActiveUserDisplayName(userId);
      const year = state.selectedYear;
      const month = state.selectedMonth;
      const categoriesMap = getCategoriesMap(userId);

      const yearSummaries = computeYearMonthSummaries({
        userId,
        year,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const yearAgg = aggregateMonthSummaries(yearSummaries);

      // YTD complete months up through current/selected month
      const ytdSummaries = yearSummaries.slice(0, month);
      const ytdAgg = aggregateMonthSummaries(ytdSummaries);

      // Meaningful month-over-month change: compare selected month vs immediately preceding month
      // ONLY when both are Complete so incomplete months aren't compared misleadingly.
      const currentSummary = yearSummaries[month - 1];
      const prevSummary = month > 1 ? yearSummaries[month - 2] : null;
      let momChangeText = 'Requires two consecutive complete months';
      let momDeltaCentavos = null;
      if (currentSummary && prevSummary && currentSummary.status === 'complete' && prevSummary.status === 'complete') {
        momDeltaCentavos = currentSummary.monthlySavingsCentavos - prevSummary.monthlySavingsCentavos;
        const sign = momDeltaCentavos > 0 ? '+' : '';
        momChangeText = `${sign}${formatCentavos(momDeltaCentavos)} vs ${prevSummary.monthShort}`;
      }

      // Filter-specific summary computation
      let filterLabel = '';
      let filteredMonthList = [];
      let customRangeResult = null;

      if (state.savingsFilterMode === 'monthly') {
        filteredMonthList = [currentSummary];
        filterLabel = `${currentSummary.monthName} ${year}`;
      } else if (state.savingsFilterMode === 'multi') {
        const chosenSet = new Set(state.multiMonths);
        filteredMonthList = yearSummaries.filter((s) => chosenSet.has(s.month));
        filterLabel =
          filteredMonthList.length > 0
            ? filteredMonthList.map((s) => s.monthShort).join(', ') + ` ${year}`
            : `No months selected (${year})`;
      } else if (state.savingsFilterMode === 'quarterly') {
        const qStart = (state.selectedQuarter - 1) * 3 + 1;
        filteredMonthList = yearSummaries.filter((s) => s.month >= qStart && s.month <= qStart + 2);
        filterLabel = `Q${state.selectedQuarter} ${year} (${MONTH_SHORT[qStart - 1]}–${MONTH_SHORT[qStart + 1]})`;
      } else if (state.savingsFilterMode === 'annual') {
        filteredMonthList = yearSummaries;
        filterLabel = `Full Year ${year}`;
      } else if (state.savingsFilterMode === 'custom') {
        customRangeResult = computeCustomDateRangeSummary({
          userId,
          startDate: state.customStartDate,
          endDate: state.customEndDate,
          monthlyRecords: state.snapshot.monthlyRecords,
          expenses: state.snapshot.expenses
        });
        filterLabel = `${state.customStartDate} to ${state.customEndDate}`;
      }

      const periodAgg =
        state.savingsFilterMode === 'custom'
          ? customRangeResult && customRangeResult.ok
            ? customRangeResult.touchedAggregate
            : null
          : aggregateMonthSummaries(filteredMonthList);

      const filterControlsHtml = renderSavingsFilterControls(year);

      dom.mainContent.innerHTML = `
        <header class="view-header">
          <div class="view-title-block">
            <span class="view-context">${escapeHtml(userName)} &middot; Savings tracker</span>
            <h1 class="view-title">Monthly Savings &amp; Period Filters</h1>
            <p class="view-subtitle">
              Finalized totals count only months marked Complete. Incomplete months are tracked separately as provisional.
            </p>
          </div>
        </header>

        <!-- Period Filter Controls -->
        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">Filter Period</h2>
              <p class="section-caption">Active selection: <strong>${escapeHtml(filterLabel)}</strong></p>
            </div>
            <div class="filter-tabs" role="tablist" aria-label="Savings filter mode">
              ${[
                ['monthly', 'Monthly'],
                ['multi', 'Multiple Months'],
                ['quarterly', 'Quarterly'],
                ['annual', 'Annually'],
                ['custom', 'Custom Date Range']
              ]
                .map(
                  ([key, label]) =>
                    `<button type="button" class="filter-tab ${state.savingsFilterMode === key ? 'active' : ''}" data-savings-mode="${key}">${label}</button>`
                )
                .join('')}
            </div>
          </div>

          ${filterControlsHtml}

          ${renderPeriodCompletenessResults(state.savingsFilterMode, periodAgg, customRangeResult, categoriesMap, currentSummary)}
        </section>

        <!-- Savings Indicators -->
        <section class="kpi-strip" aria-label="Savings indicators">
          <article class="kpi-cell is-highlighted">
            <div class="kpi-label-row">
              <span class="kpi-label">${currentSummary.monthShort} ${year} Savings</span>
              ${renderStatusBadge(currentSummary.status)}
            </div>
            <div class="kpi-value ${currentSummary.monthlySavingsCentavos > 0 ? 'is-positive' : currentSummary.monthlySavingsCentavos < 0 ? 'is-negative' : ''}">
              ${escapeHtml(formatCentavos(currentSummary.monthlySavingsCentavos))}
            </div>
            <div class="kpi-meta">Selected month net savings</div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">YTD Complete Savings</span>
              <span class="badge badge-complete">${ytdAgg.completeCount} mo.</span>
            </div>
            <div class="kpi-value ${ytdAgg.completeSavingsCentavos > 0 ? 'is-positive' : ytdAgg.completeSavingsCentavos < 0 ? 'is-negative' : ''}">
              ${escapeHtml(formatCentavos(ytdAgg.completeSavingsCentavos))}
            </div>
            <div class="kpi-meta">Jan–${currentSummary.monthShort} ${year} finalized months only</div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Average Complete Savings</span>
              <span class="badge badge-accent">${yearAgg.completeCount} mo.</span>
            </div>
            <div class="kpi-value">
              ${yearAgg.averageMonthlySavingsCentavos === null ? 'N/A' : escapeHtml(formatCentavos(yearAgg.averageMonthlySavingsCentavos))}
            </div>
            <div class="kpi-meta">Across complete months in ${year}</div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">High / Low Complete Months</span>
            </div>
            <div class="kpi-value" style="font-size:1rem; line-height:1.4">
              ${
                yearAgg.highestSavingMonth
                  ? `High: ${yearAgg.highestSavingMonth.monthShort} (${escapeHtml(formatCentavos(yearAgg.highestSavingMonth.monthlySavingsCentavos))})<br>Low: ${yearAgg.lowestSavingMonth.monthShort} (${escapeHtml(formatCentavos(yearAgg.lowestSavingMonth.monthlySavingsCentavos))})`
                  : 'No complete months yet'
              }
            </div>
            <div class="kpi-meta">${escapeHtml(momChangeText)}</div>
          </article>
        </section>

        <!-- Monthly Savings Chart -->
        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Monthly Savings Chart</h2>
              <p class="section-caption">Complete months, provisional incomplete months, and unrecorded months</p>
            </div>
          </div>
          <div id="savings-year-chart"></div>
        </section>

        <!-- Month-by-Month Savings History Table -->
        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Monthly Savings History</h2>
              <p class="section-caption">Select any month row to inspect or edit entries</p>
            </div>
          </div>
          ${renderMonthHistoryTable(yearSummaries)}
        </section>
      `;

      chartsMod.renderMonthlySavingsChart(document.getElementById('savings-year-chart'), yearSummaries, {
        selectedMonth: state.selectedMonth,
        chartLabel: `${userName} ${year} monthly savings`
      });

      bindSavingsEvents();
    }

    function renderSavingsFilterControls(year) {
      if (state.savingsFilterMode === 'multi') {
        const chosen = new Set(state.multiMonths);
        return `
          <div class="multi-month-grid" role="group" aria-label="Select multiple months">
            ${MONTH_SHORT.map((short, idx) => {
              const m = idx + 1;
              const checked = chosen.has(m);
              return `
                <label class="month-check-pill ${checked ? 'is-checked' : ''}">
                  <input type="checkbox" data-multi-month="${m}" ${checked ? 'checked' : ''}>
                  <span>${short}</span>
                </label>
              `;
            }).join('')}
          </div>
        `;
      }

      if (state.savingsFilterMode === 'quarterly') {
        const quarters = [
          [1, 'Q1 (Jan–Mar)'],
          [2, 'Q2 (Apr–Jun)'],
          [3, 'Q3 (Jul–Sep)'],
          [4, 'Q4 (Oct–Dec)']
        ];
        return `
          <div class="filter-tabs" style="margin-top:10px">
            ${quarters
              .map(
                ([q, label]) =>
                  `<button type="button" class="filter-tab ${state.selectedQuarter === q ? 'active' : ''}" data-select-quarter="${q}">${label}</button>`
              )
              .join('')}
          </div>
        `;
      }

      if (state.savingsFilterMode === 'custom') {
        return `
          <div class="custom-range-row">
            <div class="form-field">
              <label for="custom-start-date" class="form-label">Start Date</label>
              <input id="custom-start-date" type="date" class="form-input" value="${escapeHtml(state.customStartDate)}">
            </div>
            <div class="form-field">
              <label for="custom-end-date" class="form-label">End Date</label>
              <input id="custom-end-date" type="date" class="form-input" value="${escapeHtml(state.customEndDate)}">
            </div>
            <button type="button" class="btn btn-primary" id="apply-custom-range-btn">Apply Range</button>
          </div>
          <div class="callout" style="margin-top:12px">
            <strong>Custom Date Range Note:</strong> Expenses are filtered strictly by their actual transaction dates.
            Because monthly income and savings are period-based records, monthly income is never silently prorated
            when a range spans part of a month. Both exact range expenses and full touched-month summaries are shown below.
          </div>
        `;
      }

      if (state.savingsFilterMode === 'monthly') {
        return `<p class="form-hint" style="margin-top:8px">Showing ${MONTH_NAMES[state.selectedMonth - 1]} ${year}. Use the month bar above to switch months.</p>`;
      }

      return `<p class="form-hint" style="margin-top:8px">Showing all 12 months of ${year}.</p>`;
    }

    function renderPeriodCompletenessResults(mode, periodAgg, customRangeResult, categoriesMap, singleMonthSummary) {
      if (mode === 'custom') {
        if (!customRangeResult || !customRangeResult.ok) {
          return `<div class="callout callout-warning" style="margin-top:14px">${escapeHtml(customRangeResult ? customRangeResult.error : 'Invalid date range.')}</div>`;
        }
        const rangeBreakdown = computeCategoryBreakdown(customRangeResult.filteredExpenses, categoriesMap);
        return `
          <div class="inline-stat-bar">
            <div class="inline-stat">
              <div class="inline-stat-label">Expenses in Date Range</div>
              <div class="inline-stat-val">${escapeHtml(formatCentavos(customRangeResult.rangeExpensesCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Range Transactions</div>
              <div class="inline-stat-val">${customRangeResult.filteredExpenses.length}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Touched Complete Months Savings</div>
              <div class="inline-stat-val">
                ${periodAgg.completeCount > 0 ? escapeHtml(formatCentavos(periodAgg.completeSavingsCentavos)) : 'None complete'}
              </div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Touched Months Breakdown</div>
              <div class="inline-stat-val">${periodAgg.completeCount} complete · ${periodAgg.incompleteCount} incomplete · ${periodAgg.unrecordedCount} unrecorded</div>
            </div>
          </div>
          ${
            periodAgg.incompleteCount > 0
              ? `<div class="callout callout-warning" style="margin-top:12px">
                  <strong>Provisional Touched Months Included (${periodAgg.incompleteCount} incomplete):</strong>
                  If incomplete touched months are included provisionally alongside complete ones (${periodAgg.provisionalMonthCount} total active month(s)), combined touched-month savings total <strong>${escapeHtml(formatCentavos(periodAgg.provisionalSavingsCentavos))}</strong>. This is provisional and not finalized.
                </div>`
              : ''
          }
          ${
            customRangeResult.filteredExpenses.length > 0
              ? `<p class="form-hint" style="margin-top:10px">Top category in range: ${escapeHtml(rangeBreakdown.categories[0]?.name || '—')} (${escapeHtml(formatCentavos(rangeBreakdown.categories[0]?.totalCentavos || 0))})</p>`
              : ''
          }
        `;
      }

      if (!periodAgg || periodAgg.totalMonthCount === 0) {
        return `<div class="callout callout-warning" style="margin-top:14px">Select at least one month to view aggregated savings.</div>`;
      }

      if (mode === 'monthly' && singleMonthSummary) {
        return `
          <div class="inline-stat-bar">
            <div class="inline-stat">
              <div class="inline-stat-label">Monthly Income</div>
              <div class="inline-stat-val">${escapeHtml(formatCentavos(singleMonthSummary.incomeCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Monthly Expenses</div>
              <div class="inline-stat-val">${escapeHtml(formatCentavos(singleMonthSummary.totalExpensesCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Monthly Savings</div>
              <div class="inline-stat-val">${escapeHtml(formatCentavos(singleMonthSummary.monthlySavingsCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Data Status</div>
              <div class="inline-stat-val">${renderStatusBadge(singleMonthSummary.status)}</div>
            </div>
          </div>
        `;
      }

      return `
        <div class="inline-stat-bar">
          <div class="inline-stat">
            <div class="inline-stat-label">Finalized Complete Income (${periodAgg.completeCount} mo.)</div>
            <div class="inline-stat-val">${escapeHtml(formatCentavos(periodAgg.completeIncomeCentavos))}</div>
          </div>
          <div class="inline-stat">
            <div class="inline-stat-label">Finalized Complete Expenses (${periodAgg.completeCount} mo.)</div>
            <div class="inline-stat-val">${escapeHtml(formatCentavos(periodAgg.completeExpensesCentavos))}</div>
          </div>
          <div class="inline-stat">
            <div class="inline-stat-label">Finalized Complete Savings (${periodAgg.completeCount} mo.)</div>
            <div class="inline-stat-val" style="color:${periodAgg.completeSavingsCentavos >= 0 ? 'var(--positive)' : 'var(--negative)'}">
              ${escapeHtml(formatCentavos(periodAgg.completeSavingsCentavos))}
            </div>
          </div>
          <div class="inline-stat">
            <div class="inline-stat-label">Selected Period Coverage</div>
            <div class="inline-stat-val">${periodAgg.completeCount} complete · ${periodAgg.incompleteCount} incomplete · ${periodAgg.unrecordedCount} unrecorded</div>
          </div>
        </div>
        ${
          periodAgg.incompleteCount > 0
            ? `<div class="callout callout-warning" style="margin-top:12px">
                <strong>Provisional Incomplete Total (${periodAgg.incompleteCount} incomplete month(s) excluded from finalized above):</strong>
                Including incomplete months yields a <em>provisional</em> savings total of <strong>${escapeHtml(formatCentavos(periodAgg.provisionalSavingsCentavos))}</strong>
                (Income: ${escapeHtml(formatCentavos(periodAgg.provisionalIncomeCentavos))} · Expenses: ${escapeHtml(formatCentavos(periodAgg.provisionalExpensesCentavos))}).
              </div>`
            : ''
        }
      `;
    }

    function renderMonthHistoryTable(monthSummaries) {
      return `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th class="num">Income</th>
                <th class="num">Expenses</th>
                <th class="num">Savings</th>
                <th class="num">Savings Rate</th>
                <th>Data Status</th>
              </tr>
            </thead>
            <tbody>
              ${monthSummaries
                .map((s) => {
                  const savColor =
                    s.status === 'unrecorded'
                      ? 'var(--text-muted)'
                      : s.monthlySavingsCentavos >= 0
                      ? 'var(--positive)'
                      : 'var(--negative)';
                  return `
                    <tr class="table-clickable-row" data-jump-month="${s.month}">
                      <td><strong>${s.monthName}</strong></td>
                      <td class="num">${s.status === 'unrecorded' ? '—' : escapeHtml(formatCentavos(s.incomeCentavos))}</td>
                      <td class="num">${s.status === 'unrecorded' ? '—' : escapeHtml(formatCentavos(s.totalExpensesCentavos))}</td>
                      <td class="num" style="color:${savColor}; font-weight:700">
                        ${s.status === 'unrecorded' ? '—' : escapeHtml(formatCentavos(s.monthlySavingsCentavos))}
                      </td>
                      <td class="num">${s.savingsRate === null ? 'N/A' : `${s.savingsRate.toFixed(1)}%`}</td>
                      <td>${renderStatusBadge(s.status)}</td>
                    </tr>
                  `;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    function bindJumpMonthRows() {
      document.querySelectorAll('[data-jump-month]').forEach((row) => {
        row.addEventListener('click', () => {
          state.selectedMonth = Number(row.getAttribute('data-jump-month'));
          persistSessionPeriod();
          selectNav('overview');
        });
      });
    }

    function bindSavingsEvents() {
      document.querySelectorAll('[data-savings-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.savingsFilterMode = btn.getAttribute('data-savings-mode');
          renderSavingsView();
        });
      });

      document.querySelectorAll('[data-multi-month]').forEach((cb) => {
        cb.addEventListener('change', () => {
          const m = Number(cb.getAttribute('data-multi-month'));
          const set = new Set(state.multiMonths);
          if (cb.checked) set.add(m);
          else set.delete(m);
          state.multiMonths = Array.from(set).sort((a, b) => a - b);
          renderSavingsView();
        });
      });

      document.querySelectorAll('[data-select-quarter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.selectedQuarter = Number(btn.getAttribute('data-select-quarter'));
          renderSavingsView();
        });
      });

      document.getElementById('apply-custom-range-btn')?.addEventListener('click', () => {
        const startEl = document.getElementById('custom-start-date');
        const endEl = document.getElementById('custom-end-date');
        if (startEl) state.customStartDate = startEl.value;
        if (endEl) state.customEndDate = endEl.value;
        renderSavingsView();
      });

      bindJumpMonthRows();
    }

    /* ======================================================================
       VIEW 4: ANNUAL FINANCIAL OVERVIEW
       ====================================================================== */
    function renderAnnualView() {
      const userId = state.selectedIndividualUserId;
      const userName = getActiveUserDisplayName(userId);
      const year = state.selectedYear;

      const yearSummaries = computeYearMonthSummaries({
        userId,
        year,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const agg = aggregateMonthSummaries(yearSummaries);

      // Compute trend across complete months
      const completeOrdered = [...agg.completeMonths].sort((a, b) => a.month - b.month);
      let trendSummary = 'Need at least 2 complete months to establish a trend.';
      if (completeOrdered.length >= 2) {
        const first = completeOrdered[0];
        const last = completeOrdered[completeOrdered.length - 1];
        const diff = last.monthlySavingsCentavos - first.monthlySavingsCentavos;
        if (diff > 0) {
          trendSummary = `Up by ${formatCentavos(diff)} from ${first.monthShort} to ${last.monthShort}.`;
        } else if (diff < 0) {
          trendSummary = `Down by ${formatCentavos(Math.abs(diff))} from ${first.monthShort} to ${last.monthShort}.`;
        } else {
          trendSummary = `Steady between ${first.monthShort} and ${last.monthShort}.`;
        }
      }

      dom.mainContent.innerHTML = `
        <header class="view-header">
          <div class="view-title-block">
            <span class="view-context">${escapeHtml(userName)} &middot; Annual overview</span>
            <h1 class="view-title">${year} Annual Financial Summary</h1>
            <p class="view-subtitle">
              Finalized totals aggregate <strong>${agg.completeCount} complete month${agg.completeCount === 1 ? '' : 's'}</strong>.
              ${agg.incompleteCount} incomplete and ${agg.unrecordedCount} unrecorded month(s) are tracked separately.
            </p>
          </div>
          <div class="view-actions">
            <button type="button" class="btn btn-secondary" id="annual-export-csv-btn">
              ${iconSvg('download', 14)}
              <span>Export Annual CSV</span>
            </button>
          </div>
        </header>

        <section class="kpi-strip" aria-label="Annual summary cards">
          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Annual Income</span>
              <span class="badge badge-complete">${agg.completeCount} mo.</span>
            </div>
            <div class="kpi-value">${escapeHtml(formatCentavos(agg.completeIncomeCentavos))}</div>
            <div class="kpi-meta">Finalized income for ${year}</div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Annual Expenses</span>
              <span class="badge badge-complete">${agg.completeCount} mo.</span>
            </div>
            <div class="kpi-value">${escapeHtml(formatCentavos(agg.completeExpensesCentavos))}</div>
            <div class="kpi-meta">Finalized spending for ${year}</div>
          </article>

          <article class="kpi-cell ${agg.completeSavingsCentavos > 0 ? 'is-highlighted-positive' : agg.completeSavingsCentavos < 0 ? 'is-highlighted-negative' : 'is-highlighted'}">
            <div class="kpi-label-row">
              <span class="kpi-label">Annual Savings</span>
              <span class="badge ${agg.completeSavingsRate !== null && agg.completeSavingsRate >= 20 ? 'badge-complete' : 'badge-unrecorded'}">
                ${agg.completeSavingsRate === null ? 'Rate N/A' : `${agg.completeSavingsRate.toFixed(1)}%`}
              </span>
            </div>
            <div class="kpi-value ${agg.completeSavingsCentavos > 0 ? 'is-positive' : agg.completeSavingsCentavos < 0 ? 'is-negative' : ''}">
              ${escapeHtml(formatCentavos(agg.completeSavingsCentavos))}
            </div>
            <div class="kpi-meta">Across ${agg.completeCount} complete month(s)</div>
          </article>

          <article class="kpi-cell">
            <div class="kpi-label-row">
              <span class="kpi-label">Average Monthly Savings</span>
            </div>
            <div class="kpi-value">
              ${agg.averageMonthlySavingsCentavos === null ? 'N/A' : escapeHtml(formatCentavos(agg.averageMonthlySavingsCentavos))}
            </div>
            <div class="kpi-meta">Complete months average</div>
          </article>
        </section>

        ${
          agg.incompleteCount > 0
            ? `
              <section class="callout callout-warning">
                <strong>Incomplete Months in ${year} (${agg.incompleteCount}):</strong>
                ${agg.incompleteMonths.map((m) => m.monthShort).join(', ')} ${agg.incompleteCount === 1 ? 'has' : 'have'} partial records and ${agg.incompleteCount === 1 ? 'is' : 'are'} excluded from finalized totals above.
                Provisional total across all ${agg.provisionalMonthCount} active month(s):
                Income ${escapeHtml(formatCentavos(agg.provisionalIncomeCentavos))},
                Expenses ${escapeHtml(formatCentavos(agg.provisionalExpensesCentavos))},
                Provisional Savings <strong>${escapeHtml(formatCentavos(agg.provisionalSavingsCentavos))}</strong>.
              </section>
            `
            : ''
        }

        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Monthly Savings &amp; Trend</h2>
              <p class="section-caption">Complete months vs incomplete provisional months</p>
            </div>
          </div>
          <div id="annual-savings-chart"></div>
        </section>

        <section class="surface-panel card-padded">
          <div class="section-header-row" style="margin-bottom:0">
            <h2 class="section-title">Annual Highlights (${year})</h2>
          </div>
          <div class="inline-stat-bar">
            <div class="inline-stat">
              <div class="inline-stat-label">Highest-Saving Complete Month</div>
              <div class="inline-stat-val">
                ${
                  agg.highestSavingMonth
                    ? `${agg.highestSavingMonth.monthName} (${escapeHtml(formatCentavos(agg.highestSavingMonth.monthlySavingsCentavos))})`
                    : 'No complete months'
                }
              </div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Average Monthly Spending</div>
              <div class="inline-stat-val">
                ${agg.averageMonthlySpendingCentavos === null ? 'N/A' : escapeHtml(formatCentavos(agg.averageMonthlySpendingCentavos))}
              </div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Annual Savings Rate</div>
              <div class="inline-stat-val">${agg.completeSavingsRate === null ? 'N/A' : `${agg.completeSavingsRate.toFixed(1)}%`}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Month-over-Month Trend</div>
              <div class="inline-stat-val">${escapeHtml(trendSummary)}</div>
            </div>
          </div>
        </section>

        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Breakdown Table</h2>
              <p class="section-caption">Select any month row to inspect that month's overview</p>
            </div>
          </div>
          ${renderMonthHistoryTable(yearSummaries)}
        </section>
      `;

      chartsMod.renderMonthlySavingsChart(document.getElementById('annual-savings-chart'), yearSummaries, {
        showTrendLine: true,
        selectedMonth: state.selectedMonth,
        chartLabel: `${userName} ${year} annual savings chart`
      });

      document.getElementById('annual-export-csv-btn')?.addEventListener('click', () => {
        const res = backupRestore.exportAnnualSummaryCsv({
          userName,
          year,
          monthSummaries: yearSummaries
        });
        showToast(`Exported ${year} annual summary to ${res.filename}.`, 'success');
      });

      bindJumpMonthRows();
    }

    /* ======================================================================
       VIEW 5: COMBINED COUPLE'S DASHBOARD — OUR FINANCIAL JOURNEY
       ====================================================================== */
    function renderCombinedView() {
      const year = state.selectedYear;
      const month = state.selectedMonth;
      const combinedYear = computeCombinedYearSummaries({
        year,
        monthlyRecords: state.snapshot.monthlyRecords,
        expenses: state.snapshot.expenses
      });
      const currentCombined = combinedYear[month - 1];
      const annualAgg = aggregateCombinedSummaries(combinedYear);

      const combinedSavClass =
        currentCombined.combinedSavingsCentavos > 0
          ? 'is-positive'
          : currentCombined.combinedSavingsCentavos < 0
          ? 'is-negative'
          : '';

      dom.mainContent.innerHTML = `
        <header class="view-header">
          <div class="view-title-block">
            <span class="view-context">Combined &middot; Household ledger</span>
            <h1 class="view-title">
              <span>Our <span class="serif-accent">Financial Journey</span></span>
              ${renderStatusBadge(currentCombined.status)}
            </h1>
            <p class="view-subtitle">
              ${currentCombined.monthName} ${year}: sums Ali's and Centein's individual records cleanly without altering personal entries or double-counting internal transfers.
            </p>
          </div>
          <div class="view-actions">
            <button type="button" class="btn btn-secondary btn-sm" id="comb-open-ali-btn">Open Ali</button>
            <button type="button" class="btn btn-secondary btn-sm" id="comb-open-centein-btn">Open Centein</button>
          </div>
        </header>

        <!-- Partner & Combined Comparison -->
        <section class="partner-grid" aria-label="Partner and combined monthly savings">
          <article class="partner-card card-ali">
            <div class="kpi-label-row">
              <span class="kpi-label">Ali's Savings</span>
              ${renderStatusBadge(currentCombined.ali.status)}
            </div>
            <div class="kpi-value" style="color:var(--ali-color)">
              ${escapeHtml(formatCentavos(currentCombined.aliSavingsCentavos))}
            </div>
            <div class="kpi-meta">Income ${escapeHtml(formatCentavos(currentCombined.ali.incomeCentavos))} &minus; Expenses ${escapeHtml(formatCentavos(currentCombined.ali.totalExpensesCentavos))}</div>
          </article>

          <article class="partner-card card-centein">
            <div class="kpi-label-row">
              <span class="kpi-label">Centein's Savings</span>
              ${renderStatusBadge(currentCombined.centein.status)}
            </div>
            <div class="kpi-value" style="color:var(--centein-color)">
              ${escapeHtml(formatCentavos(currentCombined.centeinSavingsCentavos))}
            </div>
            <div class="kpi-meta">Income ${escapeHtml(formatCentavos(currentCombined.centein.incomeCentavos))} &minus; Expenses ${escapeHtml(formatCentavos(currentCombined.centein.totalExpensesCentavos))}</div>
          </article>

          <article class="partner-card card-combined">
            <div class="kpi-label-row">
              <span class="kpi-label">Combined Savings</span>
              ${renderStatusBadge(currentCombined.status)}
            </div>
            <div class="kpi-value ${combinedSavClass}">
              ${escapeHtml(formatCentavos(currentCombined.combinedSavingsCentavos))}
            </div>
            <div class="kpi-meta">
              ${
                currentCombined.status === 'complete'
                  ? 'Both partners Complete'
                  : currentCombined.status === 'partial'
                  ? 'Provisional: awaiting both Complete'
                  : 'Unrecorded period'
              }
            </div>
          </article>
        </section>

        <!-- Combined Cash Flow Totals -->
        <section class="household-flow-bar" aria-label="Combined monthly income and expenses">
          <article class="kpi-cell">
            <div>
              <div class="kpi-label">Combined Household Income</div>
              <div class="kpi-meta">${currentCombined.monthShort} ${year}</div>
            </div>
            <div class="kpi-value">${escapeHtml(formatCentavos(currentCombined.combinedIncomeCentavos))}</div>
          </article>

          <article class="kpi-cell">
            <div>
              <div class="kpi-label">Combined Household Expenses</div>
              <div class="kpi-meta">${currentCombined.monthShort} ${year}</div>
            </div>
            <div class="kpi-value">${escapeHtml(formatCentavos(currentCombined.combinedExpensesCentavos))}</div>
          </article>
        </section>

        <!-- Couple's Annual Savings -->
        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Couple's Annual Savings</h2>
              <p class="section-caption">
                Finalized annual combined totals include only the <strong>${annualAgg.completeCount} month${annualAgg.completeCount === 1 ? '' : 's'}</strong> where both Ali and Centein marked the period Complete.
              </p>
            </div>
            <span class="badge ${annualAgg.completeCount > 0 ? 'badge-complete' : 'badge-unrecorded'}">
              ${annualAgg.completeCount} mutually complete · ${annualAgg.partialCount} partial · ${annualAgg.unrecordedCount} unrecorded
            </span>
          </div>

          <div class="inline-stat-bar" style="margin-top:0; border-top:none; padding-top:0">
            <div class="inline-stat">
              <div class="inline-stat-label">Finalized Combined Savings</div>
              <div class="inline-stat-val" style="color:${annualAgg.completeCombinedSavingsCentavos >= 0 ? 'var(--positive)' : 'var(--negative)'}">
                ${escapeHtml(formatCentavos(annualAgg.completeCombinedSavingsCentavos))}
              </div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Ali's Share (Complete Mo.)</div>
              <div class="inline-stat-val" style="color:var(--ali-color)">${escapeHtml(formatCentavos(annualAgg.completeAliSavingsCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Centein's Share (Complete Mo.)</div>
              <div class="inline-stat-val" style="color:var(--centein-color)">${escapeHtml(formatCentavos(annualAgg.completeCenteinSavingsCentavos))}</div>
            </div>
            <div class="inline-stat">
              <div class="inline-stat-label">Finalized Savings Rate</div>
              <div class="inline-stat-val">${annualAgg.completeSavingsRate === null ? 'N/A' : `${annualAgg.completeSavingsRate.toFixed(1)}%`}</div>
            </div>
          </div>

          ${
            annualAgg.partialCount > 0
              ? `<div class="callout callout-warning" style="margin-top:16px">
                  <strong>Partial / Provisional Months (${annualAgg.partialCount}):</strong>
                  ${annualAgg.partialMonths.map((m) => m.monthShort).join(', ')} ${annualAgg.partialCount === 1 ? 'has' : 'have'} incomplete records for at least one partner and ${annualAgg.partialCount === 1 ? 'is' : 'are'} excluded from finalized annual savings.
                  Provisional combined total across all ${annualAgg.provisionalMonthCount} active month(s): <strong>${escapeHtml(formatCentavos(annualAgg.provisionalCombinedSavingsCentavos))}</strong>.
                </div>`
              : ''
          }
        </section>

        <!-- Combined Chart -->
        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Individual vs Combined Savings</h2>
              <p class="section-caption">Comparing Ali, Centein, and Combined household savings month by month</p>
            </div>
          </div>
          <div id="combined-comparison-chart"></div>
        </section>

        <!-- Comparison Table -->
        <section class="surface-panel card-padded">
          <div class="section-header-row">
            <div>
              <h2 class="section-title">${year} Month-by-Month Comparison</h2>
              <p class="section-caption">Combined Savings = Ali's Savings + Centein's Savings</p>
            </div>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th class="num">Ali's Savings</th>
                  <th>Ali Status</th>
                  <th class="num">Centein's Savings</th>
                  <th>Centein Status</th>
                  <th class="num">Combined Savings</th>
                  <th>Combined Status</th>
                </tr>
              </thead>
              <tbody>
                ${combinedYear
                  .map((m) => {
                    return `
                      <tr class="table-clickable-row" data-combined-month="${m.month}">
                        <td><strong>${m.monthName}</strong></td>
                        <td class="num">${m.ali.hasActivity ? escapeHtml(formatCentavos(m.aliSavingsCentavos)) : '—'}</td>
                        <td>${renderStatusBadge(m.ali.status)}</td>
                        <td class="num">${m.centein.hasActivity ? escapeHtml(formatCentavos(m.centeinSavingsCentavos)) : '—'}</td>
                        <td>${renderStatusBadge(m.centein.status)}</td>
                        <td class="num"><strong>${m.status === 'unrecorded' ? '—' : escapeHtml(formatCentavos(m.combinedSavingsCentavos))}</strong></td>
                        <td>${renderStatusBadge(m.status)}</td>
                      </tr>
                    `;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
          <div class="callout" style="margin-top:16px">
            <strong>Accounting Integrity Note:</strong> Combined savings equal the sum of Ali's and Centein's individually retained monthly savings, reflecting combined household capacity rather than a single joint bank account. Transfers between personal savings and a shared account will never be double-counted as new income.
          </div>
        </section>
      `;

      chartsMod.renderCombinedComparisonChart(
        document.getElementById('combined-comparison-chart'),
        combinedYear,
        state.selectedMonth
      );

      document.getElementById('comb-open-ali-btn')?.addEventListener('click', () => selectProfile('ali'));
      document.getElementById('comb-open-centein-btn')?.addEventListener('click', () => selectProfile('centein'));
      document.querySelectorAll('[data-combined-month]').forEach((row) => {
        row.addEventListener('click', () => {
          selectPeriod(year, Number(row.getAttribute('data-combined-month')));
        });
      });
    }

    /* ======================================================================
       VIEW 6: DATA & BACKUPS (JSON EXPORT / VALIDATION / MERGE / REPLACE)
       ====================================================================== */
    function renderBackupsView() {
      const counts = {
        users: state.snapshot.users.length,
        monthlyRecords: state.snapshot.monthlyRecords.length,
        categories: state.snapshot.categories.length,
        expenses: state.snapshot.expenses.length,
        savingsTransactions: state.snapshot.savingsTransactions.length
      };

      const previewHtml = renderBackupPreviewSection();

      dom.mainContent.innerHTML = `
        <header class="view-header">
          <div class="view-title-block">
            <span class="view-context">Data ownership &amp; portability</span>
            <h1 class="view-title">Data &amp; Backups</h1>
            <p class="view-subtitle">
              Export local IndexedDB records to a portable JSON file or restore from an exported backup.
            </p>
          </div>
        </header>

        <section class="callout">
          <strong>Local Storage Disclosure:</strong>
          Your financial database lives exclusively inside this browser profile's <strong>IndexedDB</strong> storage
          (<code>couple_finance_tracker</code>) for this site origin. Static hosting never automatically backs up or syncs records across devices, browsers, or profiles. Export a JSON backup regularly to safeguard history or move data between devices.
        </section>

        <section class="two-col-equal">
          <article class="surface-panel card-padded">
            <h2 class="section-title">Export Full JSON Backup</h2>
            <p class="section-caption" style="margin-bottom:14px">
              Downloads a complete snapshot of both Ali's and Centein's records in <code>.json</code> format. Nothing leaves your browser.
            </p>
            <div class="preview-stats-grid">
              <div class="inline-stat"><div class="inline-stat-label">Users</div><div class="inline-stat-val">${counts.users}</div></div>
              <div class="inline-stat"><div class="inline-stat-label">Monthly Records</div><div class="inline-stat-val">${counts.monthlyRecords}</div></div>
              <div class="inline-stat"><div class="inline-stat-label">Categories</div><div class="inline-stat-val">${counts.categories}</div></div>
              <div class="inline-stat"><div class="inline-stat-label">Expenses</div><div class="inline-stat-val">${counts.expenses}</div></div>
              <div class="inline-stat"><div class="inline-stat-label">Savings Tx</div><div class="inline-stat-val">${counts.savingsTransactions}</div></div>
            </div>
            <button type="button" class="btn btn-primary" id="export-json-backup-btn">
              ${iconSvg('download', 15)}
              <span>Download JSON Backup</span>
            </button>
          </article>

          <article class="surface-panel card-padded">
            <h2 class="section-title">Import / Restore JSON Backup</h2>
            <p class="section-caption" style="margin-bottom:14px">
              Select a <code>.json</code> backup file. Every record, date, amount, and category reference is validated before any database write begins.
            </p>
            <div class="form-field">
              <label for="backup-file-input" class="form-label">Choose JSON Backup File</label>
              <input id="backup-file-input" type="file" accept=".json,application/json" class="form-input">
            </div>
            <div id="backup-preview-container" style="margin-top:14px">
              ${previewHtml}
            </div>
          </article>
        </section>
      `;

      document.getElementById('export-json-backup-btn')?.addEventListener('click', () => {
        try {
          const { filename } = backupRestore.triggerJsonBackupDownload(state.snapshot);
          showToast(`JSON backup exported: ${filename}`, 'success');
        } catch (err) {
          showToast(err.message || 'Failed to export JSON backup.', 'error');
        }
      });

      const fileInput = document.getElementById('backup-file-input');
      fileInput?.addEventListener('change', async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          state.pendingBackupFilename = file.name;
          state.pendingBackupAnalysis = backupRestore.validateAndAnalyzeBackup(text, state.snapshot);
          renderBackupsView();
        } catch (err) {
          state.pendingBackupAnalysis = { ok: false, errors: [`Could not read file: ${err.message}`] };
          renderBackupsView();
        }
      });

      bindBackupActionButtons();
    }

    function renderBackupPreviewSection() {
      const analysis = state.pendingBackupAnalysis;
      if (!analysis) {
        return `<p class="form-hint">No backup file loaded yet.</p>`;
      }

      if (!analysis.ok) {
        return `
          <div class="callout callout-warning" role="alert">
            <strong>Backup Validation Failed (${escapeHtml(state.pendingBackupFilename)}):</strong>
            <ul style="margin:8px 0 0; padding-left:18px">
              ${analysis.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
            </ul>
            <p style="margin:8px 0 0">Your local IndexedDB database was not modified.</p>
          </div>
        `;
      }

      const { counts, mergePlan, payload } = analysis;
      const skipped = mergePlan.skippedCounts;

      return `
        <div class="surface-inset" style="padding:14px">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap">
            <strong>Valid Backup: ${escapeHtml(state.pendingBackupFilename)}</strong>
            <span class="badge badge-complete">Schema v${payload.schemaVersion}</span>
          </div>
          <p class="form-hint" style="margin-top:4px">
            Exported: ${payload.exportedAt ? escapeHtml(new Date(payload.exportedAt).toLocaleString()) : 'Timestamp not specified'}
          </p>
          <div class="preview-stats-grid">
            <div class="inline-stat"><div class="inline-stat-label">Users</div><div class="inline-stat-val">${counts.users}</div></div>
            <div class="inline-stat"><div class="inline-stat-label">Months</div><div class="inline-stat-val">${counts.monthlyRecords}</div></div>
            <div class="inline-stat"><div class="inline-stat-label">Categories</div><div class="inline-stat-val">${counts.categories}</div></div>
            <div class="inline-stat"><div class="inline-stat-label">Expenses</div><div class="inline-stat-val">${counts.expenses}</div></div>
            <div class="inline-stat"><div class="inline-stat-label">Savings Tx</div><div class="inline-stat-val">${counts.savingsTransactions}</div></div>
          </div>

          <div class="callout" style="margin-bottom:12px">
            <strong>Merge Conflict Rules:</strong> Existing local records are <em>never silently overwritten</em>.
            Merging this file will add <strong>${mergePlan.monthlyRecordsToAdd.length}</strong> monthly record(s),
            <strong>${mergePlan.categoriesToAdd.length}</strong> new categor${mergePlan.categoriesToAdd.length === 1 ? 'y' : 'ies'}, and
            <strong>${mergePlan.expensesToAdd.length}</strong> expense(s), while preserving and skipping
            ${skipped.monthlyRecords} existing month record(s), ${skipped.categories} existing categor${skipped.categories === 1 ? 'y' : 'ies'}, and ${skipped.expenses} existing expense(s).
          </div>

          <div class="view-actions">
            <button type="button" class="btn btn-primary btn-sm" id="backup-merge-btn">Merge Non-Conflicting Records</button>
            <button type="button" class="btn btn-danger btn-sm" id="backup-replace-btn">Replace All Local Data</button>
            <button type="button" class="btn btn-ghost btn-sm" id="backup-clear-preview-btn">Cancel</button>
          </div>
        </div>
      `;
    }

    function bindBackupActionButtons() {
      document.getElementById('backup-clear-preview-btn')?.addEventListener('click', () => {
        state.pendingBackupAnalysis = null;
        state.pendingBackupFilename = '';
        renderBackupsView();
      });

      document.getElementById('backup-merge-btn')?.addEventListener('click', async (e) => {
        const analysis = state.pendingBackupAnalysis;
        if (!analysis || !analysis.ok) return;
        const btn = e.currentTarget;
        btn.disabled = true;
        setStorageStatus('saving', 'Merging...');
        try {
          const res = await dataAccess.applyBackupImport({
            mode: 'merge',
            payload: analysis.payload,
            mergePlan: analysis.mergePlan
          });
          state.pendingBackupAnalysis = null;
          state.pendingBackupFilename = '';
          state.snapshot = await dataAccess.getAllData();
          setStorageStatus('saved', 'Saved on this device');
          triggerBackgroundSync();
          showToast(
            `Merged backup: +${res.addedMonthlyRecords} month(s), +${res.addedCategories} category(ies), +${res.addedExpenses} expense(s).`,
            'success'
          );
          renderApp();
        } catch (err) {
          setStorageStatus('error', 'Import failed');
          showToast(err.message || 'Merge import failed.', 'error');
          btn.disabled = false;
        }
      });

      document.getElementById('backup-replace-btn')?.addEventListener('click', () => {
        if (!state.pendingBackupAnalysis || !state.pendingBackupAnalysis.ok) return;
        openConfirmReplaceModal(state.pendingBackupAnalysis);
      });
    }

    /* ======================================================================
       MODALS (ACCESSIBLE DIALOGS)
       ====================================================================== */
    function openModal(html, onMount) {
      dom.modalRoot.innerHTML = `<div class="modal-panel" role="dialog" aria-modal="true">${html}</div>`;
      dom.modalRoot.classList.remove('hidden');

      const close = () => {
        dom.modalRoot.classList.add('hidden');
        dom.modalRoot.innerHTML = '';
        document.removeEventListener('keydown', onKeyDown);
      };

      const onKeyDown = (e) => {
        if (e.key === 'Escape') close();
      };

      document.addEventListener('keydown', onKeyDown);
      dom.modalRoot.onclick = (e) => {
        if (e.target === dom.modalRoot) close();
      };

      dom.modalRoot.querySelectorAll('[data-close-modal]').forEach((btn) => {
        btn.addEventListener('click', close);
      });

      if (onMount) onMount(close);
      const firstInput = dom.modalRoot.querySelector('input, select, button.btn-primary');
      if (firstInput) firstInput.focus();
    }

    function openExpenseModal(existingExpense = null) {
      const userId = existingExpense ? existingExpense.userId : state.selectedIndividualUserId;
      const userName = getActiveUserDisplayName(userId);
      const isEdit = Boolean(existingExpense);

      const allUserCats = getUserCategories(userId, true);
      const activeCats = allUserCats.filter((c) => !c.isArchived);
      const selectableCats = existingExpense
        ? allUserCats.filter((c) => !c.isArchived || c.id === existingExpense.categoryId)
        : activeCats;

      let defaultDate;
      if (isEdit) {
        defaultDate = existingExpense.expenseDate;
      } else if (state.selectedYear === manilaNow.year && state.selectedMonth === manilaNow.month) {
        defaultDate = manilaNow.isoDate;
      } else {
        defaultDate = `${state.selectedYear}-${String(state.selectedMonth).padStart(2, '0')}-01`;
      }

      openModal(
        `
          <div class="modal-header">
            <h2 class="modal-title">${isEdit ? 'Edit Expense' : `Add Expense (${escapeHtml(userName)})`}</h2>
            <button type="button" class="icon-btn icon-btn-sm" data-close-modal aria-label="Close modal">${iconSvg('x', 15)}</button>
          </div>
          <form id="expense-modal-form" class="form-grid" novalidate>
            <div class="form-field">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px">
                <label for="exp-category-select" class="form-label">Category</label>
                <button type="button" class="btn btn-ghost btn-xs" id="toggle-inline-new-cat">+ New Category</button>
              </div>
              <select id="exp-category-select" class="form-select">
                ${
                  selectableCats.length === 0
                    ? '<option value="">No categories yet. Create one below.</option>'
                    : selectableCats
                        .map(
                          (c) =>
                            `<option value="${escapeHtml(c.id)}" ${existingExpense && existingExpense.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.name)}${c.isArchived ? ' (Archived)' : ''}</option>`
                        )
                        .join('')
                }
              </select>
              <div id="inline-new-cat-row" class="${selectableCats.length === 0 ? '' : 'hidden'}" style="display:flex; gap:8px; margin-top:6px">
                <input id="inline-new-cat-input" type="text" class="form-input" placeholder="e.g. Food & Dining" maxlength="60">
                <button type="button" class="btn btn-secondary btn-sm" id="inline-create-cat-btn">Add</button>
              </div>
            </div>

            <div class="form-field">
              <label for="exp-desc-input" class="form-label">Description</label>
              <input id="exp-desc-input" type="text" class="form-input" maxlength="140" placeholder="e.g. Monthly groceries" value="${escapeHtml(existingExpense ? existingExpense.description : '')}">
            </div>

            <div class="two-col-equal">
              <div class="form-field">
                <label for="exp-amount-input" class="form-label">Amount (&#8369;)</label>
                <input id="exp-amount-input" type="text" inputmode="decimal" class="form-input" placeholder="0.00" value="${escapeHtml(existingExpense ? centavosToInputValue(existingExpense.amountCentavos) : '')}">
              </div>
              <div class="form-field">
                <label for="exp-date-input" class="form-label">Expense Date</label>
                <input id="exp-date-input" type="date" class="form-input" value="${escapeHtml(defaultDate)}">
              </div>
            </div>

            <p id="expense-modal-error" class="form-error hidden" role="alert"></p>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-primary" id="expense-modal-submit">${isEdit ? 'Update Expense' : 'Add Expense'}</button>
            </div>
          </form>
        `,
        (close) => {
          const form = document.getElementById('expense-modal-form');
          const catSelect = document.getElementById('exp-category-select');
          const toggleInlineBtn = document.getElementById('toggle-inline-new-cat');
          const inlineRow = document.getElementById('inline-new-cat-row');
          const inlineInput = document.getElementById('inline-new-cat-input');
          const inlineAddBtn = document.getElementById('inline-create-cat-btn');
          const errEl = document.getElementById('expense-modal-error');
          const submitBtn = document.getElementById('expense-modal-submit');

          const showErr = (msg) => {
            errEl.textContent = msg;
            errEl.classList.remove('hidden');
          };

          toggleInlineBtn?.addEventListener('click', () => {
            inlineRow.classList.toggle('hidden');
            if (!inlineRow.classList.contains('hidden')) inlineInput.focus();
          });

          inlineAddBtn?.addEventListener('click', async () => {
            errEl.classList.add('hidden');
            const name = inlineInput.value.trim();
            if (!name) {
              showErr('Enter a category name to add.');
              return;
            }
            inlineAddBtn.disabled = true;
            setStorageStatus('saving', 'Saving...');
            try {
              const created = await dataAccess.addCategory(userId, name);
              state.snapshot = await dataAccess.getAllData();
              setStorageStatus('saved', 'Saved on this device');
              triggerBackgroundSync();
              if (catSelect.options.length === 1 && catSelect.options[0].value === '') {
                catSelect.innerHTML = '';
              }
              const opt = document.createElement('option');
              opt.value = created.id;
              opt.textContent = created.name;
              opt.selected = true;
              catSelect.appendChild(opt);
              inlineInput.value = '';
              inlineRow.classList.add('hidden');
              showToast(`Category "${created.name}" created.`, 'success');
            } catch (err) {
              setStorageStatus('error', 'Save failed');
              showErr(err.message || 'Could not create category.');
            } finally {
              inlineAddBtn.disabled = false;
            }
          });

          let submitting = false;
          form.addEventListener('submit', async (e) => {
            e.preventDefault();
            if (submitting) return;
            errEl.classList.add('hidden');

            const categoryId = catSelect.value;
            const description = document.getElementById('exp-desc-input').value;
            const rawAmount = document.getElementById('exp-amount-input').value;
            const expenseDate = document.getElementById('exp-date-input').value;

            if (!categoryId) {
              showErr('Please select or create a category first.');
              return;
            }
            const parsedAmt = parsePesoToCentavos(rawAmount, { allowZero: false });
            if (!parsedAmt.ok) {
              showErr(parsedAmt.error);
              return;
            }
            if (!isValidIsoDate(expenseDate)) {
              showErr('Please select a valid expense date.');
              return;
            }

            submitting = true;
            submitBtn.disabled = true;
            setStorageStatus('saving', 'Saving...');

            try {
              if (isEdit) {
                await dataAccess.updateExpense(existingExpense.id, {
                  userId,
                  categoryId,
                  description,
                  rawAmount,
                  expenseDate
                });
              } else {
                await dataAccess.addExpense({
                  userId,
                  categoryId,
                  description,
                  rawAmount,
                  expenseDate
                });
              }

              state.snapshot = await dataAccess.getAllData();
              setStorageStatus('saved', 'Saved on this device');
              triggerBackgroundSync();

              const [expY, expM] = expenseDate.split('-').map(Number);
              if (expY !== state.selectedYear || expM !== state.selectedMonth) {
                showToast(
                  `${isEdit ? 'Expense updated' : 'Expense added'} under ${MONTH_NAMES[expM - 1]} ${expY}.`,
                  'success'
                );
              } else {
                showToast(isEdit ? 'Expense updated.' : 'Expense added.', 'success');
              }

              close();
              renderApp();
            } catch (err) {
              setStorageStatus('error', 'Save failed');
              showErr(err.message || 'Could not save expense.');
              submitting = false;
              submitBtn.disabled = false;
            }
          });
        }
      );
    }

    function openDeleteExpenseModal(expense) {
      const catName = getCategoriesMap(expense.userId).get(expense.categoryId)?.name || 'Uncategorized';
      openModal(
        `
          <div class="modal-header">
            <h2 class="modal-title">Delete Expense</h2>
            <button type="button" class="icon-btn icon-btn-sm" data-close-modal aria-label="Close modal">${iconSvg('x', 15)}</button>
          </div>
          <p class="section-caption">Are you sure you want to delete this expense? This updates your monthly totals immediately.</p>
          <div class="surface-inset" style="padding:12px">
            <div><strong>${escapeHtml(catName)}</strong> &middot; ${escapeHtml(formatCentavos(expense.amountCentavos))}</div>
            <div class="form-hint">${escapeHtml(expense.description || 'No description')} · ${escapeHtml(formatFullDate(expense.expenseDate))}</div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
            <button type="button" class="btn btn-danger" id="confirm-delete-expense-btn">Delete Expense</button>
          </div>
        `,
        (close) => {
          const confirmBtn = document.getElementById('confirm-delete-expense-btn');
          confirmBtn.addEventListener('click', async () => {
            confirmBtn.disabled = true;
            setStorageStatus('saving', 'Deleting...');
            try {
              await dataAccess.deleteExpense(expense.id, expense.userId);
              state.snapshot = await dataAccess.getAllData();
              setStorageStatus('saved', 'Saved on this device');
              triggerBackgroundSync();
              showToast('Expense deleted.', 'success');
              close();
              renderApp();
            } catch (err) {
              setStorageStatus('error', 'Delete failed');
              showToast(err.message || 'Failed to delete expense.', 'error');
              confirmBtn.disabled = false;
            }
          });
        }
      );
    }

    function openCategoryManagerModal(userId) {
      const userName = getActiveUserDisplayName(userId);
      const categories = getUserCategories(userId, true);

      openModal(
        `
          <div class="modal-header">
            <h2 class="modal-title">${escapeHtml(userName)}'s Categories</h2>
            <button type="button" class="icon-btn icon-btn-sm" data-close-modal aria-label="Close modal">${iconSvg('x', 15)}</button>
          </div>
          <p class="form-hint">Categories belong exclusively to ${escapeHtml(userName)}. Archiving a category hides it from new expenses while preserving historical records.</p>

          <form id="add-cat-form" style="display:flex; gap:8px">
            <label for="new-cat-name-input" class="sr-only">New category name</label>
            <input id="new-cat-name-input" type="text" class="form-input" placeholder="New category name..." maxlength="60">
            <button type="submit" class="btn btn-primary">Add</button>
          </form>

          ${
            userId === 'centein' && categories.length === 0
              ? `<button type="button" class="btn btn-secondary btn-sm" id="add-centein-starters-btn">Add Optional Starter Categories</button>`
              : ''
          }

          <p id="cat-modal-error" class="form-error hidden" role="alert"></p>

          <div class="category-manager-list" id="cat-manager-list">
            ${
              categories.length === 0
                ? '<p class="form-hint">No categories created yet.</p>'
                : categories
                    .map(
                      (c) => `
                        <div class="category-manager-row">
                          <div style="min-width:0; flex:1">
                            <strong>${escapeHtml(c.name)}</strong>
                            ${c.isArchived ? '<span class="badge badge-unrecorded" style="margin-left:6px">Archived</span>' : ''}
                          </div>
                          <div class="row-actions">
                            <button type="button" class="btn btn-ghost btn-xs" data-rename-cat="${escapeHtml(c.id)}">Rename</button>
                            <button type="button" class="btn btn-secondary btn-xs" data-archive-cat="${escapeHtml(c.id)}" data-archived="${c.isArchived ? '1' : '0'}">
                              ${c.isArchived ? 'Restore' : 'Archive'}
                            </button>
                          </div>
                        </div>
                      `
                    )
                    .join('')
            }
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close-modal>Done</button>
          </div>
        `,
        (close) => {
          const errEl = document.getElementById('cat-modal-error');
          const showErr = (msg) => {
            errEl.textContent = msg;
            errEl.classList.remove('hidden');
          };

          document.getElementById('add-cat-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            errEl.classList.add('hidden');
            const input = document.getElementById('new-cat-name-input');
            const name = input.value.trim();
            if (!name) {
              showErr('Category name cannot be empty.');
              return;
            }
            setStorageStatus('saving', 'Saving...');
            try {
              await dataAccess.addCategory(userId, name);
              state.snapshot = await dataAccess.getAllData();
              setStorageStatus('saved', 'Saved on this device');
              triggerBackgroundSync();
              showToast(`Category "${name}" added.`, 'success');
              close();
              openCategoryManagerModal(userId);
              renderApp();
            } catch (err) {
              setStorageStatus('error', 'Save failed');
              showErr(err.message);
            }
          });

          document.getElementById('add-centein-starters-btn')?.addEventListener('click', async () => {
            setStorageStatus('saving', 'Saving...');
            try {
              const res = await dataAccess.addStarterCategoriesForCentein();
              state.snapshot = await dataAccess.getAllData();
              setStorageStatus('saved', 'Saved on this device');
              triggerBackgroundSync();
              showToast(`Added ${res.added} starter categories for Centein.`, 'success');
              close();
              openCategoryManagerModal('centein');
              renderApp();
            } catch (err) {
              setStorageStatus('error', 'Save failed');
              showErr(err.message);
            }
          });

          document.querySelectorAll('[data-rename-cat]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const catId = btn.getAttribute('data-rename-cat');
              const cat = state.snapshot.categories.find((c) => c.id === catId);
              if (!cat) return;

              const row = btn.closest('.category-manager-row');
              row.innerHTML = `
                <input type="text" class="form-input" style="min-height:34px; flex:1" value="${escapeHtml(cat.name)}" maxlength="60" id="inline-rename-field">
                <button type="button" class="btn btn-primary btn-xs" id="inline-rename-save">Save</button>
                <button type="button" class="btn btn-ghost btn-xs" id="inline-rename-cancel">Cancel</button>
              `;
              const renameInput = document.getElementById('inline-rename-field');
              renameInput.focus();

              document.getElementById('inline-rename-cancel').addEventListener('click', () => {
                close();
                openCategoryManagerModal(userId);
              });

              document.getElementById('inline-rename-save').addEventListener('click', async () => {
                errEl.classList.add('hidden');
                setStorageStatus('saving', 'Saving...');
                try {
                  await dataAccess.renameCategory(catId, userId, renameInput.value);
                  state.snapshot = await dataAccess.getAllData();
                  setStorageStatus('saved', 'Saved on this device');
                  triggerBackgroundSync();
                  showToast('Category renamed.', 'success');
                  close();
                  openCategoryManagerModal(userId);
                  renderApp();
                } catch (err) {
                  setStorageStatus('error', 'Save failed');
                  showErr(err.message);
                }
              });
            });
          });

          document.querySelectorAll('[data-archive-cat]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const catId = btn.getAttribute('data-archive-cat');
              const currentlyArchived = btn.getAttribute('data-archived') === '1';
              setStorageStatus('saving', 'Saving...');
              try {
                await dataAccess.toggleArchiveCategory(catId, userId, !currentlyArchived);
                state.snapshot = await dataAccess.getAllData();
                setStorageStatus('saved', 'Saved on this device');
                triggerBackgroundSync();
                showToast(currentlyArchived ? 'Category restored.' : 'Category archived.', 'success');
                close();
                openCategoryManagerModal(userId);
                renderApp();
              } catch (err) {
                setStorageStatus('error', 'Save failed');
                showErr(err.message);
              }
            });
          });
        }
      );
    }

    function openConfirmReplaceModal(analysis) {
      openModal(
        `
          <div class="modal-header">
            <h2 class="modal-title">Confirm Full Database Replace</h2>
            <button type="button" class="icon-btn icon-btn-sm" data-close-modal aria-label="Close modal">${iconSvg('x', 15)}</button>
          </div>
          <div class="callout callout-warning">
            This will permanently replace <strong>all current local records</strong> in this browser's IndexedDB database with the contents of <strong>${escapeHtml(state.pendingBackupFilename)}</strong> (${analysis.counts.monthlyRecords} monthly record(s), ${analysis.counts.expenses} expense(s)).
          </div>
          <label style="display:flex; align-items:center; gap:8px; font-size:0.86rem; cursor:pointer">
            <input type="checkbox" id="confirm-replace-checkbox">
            <span>I understand this replaces all current local data in this browser.</span>
          </label>
          <div class="modal-footer">
            <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
            <button type="button" class="btn btn-danger" id="confirm-replace-execute-btn" disabled>Replace Local Database</button>
          </div>
        `,
        (close) => {
          const cb = document.getElementById('confirm-replace-checkbox');
          const execBtn = document.getElementById('confirm-replace-execute-btn');
          cb.addEventListener('change', () => {
            execBtn.disabled = !cb.checked;
          });

          execBtn.addEventListener('click', async () => {
            execBtn.disabled = true;
            setStorageStatus('saving', 'Restoring...');
            try {
              await dataAccess.applyBackupImport({
                mode: 'replace',
                payload: analysis.payload
              });
              state.pendingBackupAnalysis = null;
              state.pendingBackupFilename = '';
              state.snapshot = await dataAccess.getAllData();
              setStorageStatus('saved', 'Saved on this device');
              triggerBackgroundSync();
              showToast('Backup restored successfully.', 'success');
              close();
              renderApp();
            } catch (err) {
              setStorageStatus('error', 'Restore failed');
              showToast(err.message || 'Could not restore backup.', 'error');
              execBtn.disabled = false;
            }
          });
        }
      );
    }

    function openJumpYearModal() {
      openModal(
        `
          <div class="modal-header">
            <h2 class="modal-title">Go to Year</h2>
            <button type="button" class="icon-btn icon-btn-sm" data-close-modal aria-label="Close modal">${iconSvg('x', 15)}</button>
          </div>
          <form id="jump-year-form" class="form-grid">
            <div class="form-field">
              <label for="jump-year-input" class="form-label">Year (${MIN_YEAR}–${MAX_YEAR})</label>
              <input id="jump-year-input" type="number" class="form-input" min="${MIN_YEAR}" max="${MAX_YEAR}" value="${state.selectedYear}">
            </div>
            <p id="jump-year-error" class="form-error hidden"></p>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" data-close-modal>Cancel</button>
              <button type="submit" class="btn btn-primary">Open Year</button>
            </div>
          </form>
        `,
        (close) => {
          document.getElementById('jump-year-form').addEventListener('submit', (e) => {
            e.preventDefault();
            const val = Number(document.getElementById('jump-year-input').value);
            if (!Number.isInteger(val) || val < MIN_YEAR || val > MAX_YEAR) {
              const err = document.getElementById('jump-year-error');
              err.textContent = `Enter a valid year between ${MIN_YEAR} and ${MAX_YEAR}.`;
              err.classList.remove('hidden');
              return;
            }
            close();
            selectPeriod(val, state.selectedMonth);
          });
        }
      );
    }

    function openSettingsModal() {
      const activeUserId = state.selectedIndividualUserId;
      const syncCfg = cloudSync ? cloudSync.getConfig() : { url: '', key: '' };
      const lastSync = cloudSync ? cloudSync.getLastSyncAt() : null;
      openModal(
        `
          <div class="modal-header">
            <h2 class="modal-title">Settings &amp; Storage Info</h2>
            <button type="button" class="icon-btn icon-btn-sm" data-close-modal aria-label="Close modal">${iconSvg('x', 15)}</button>
          </div>

          <div class="surface-inset" style="padding:14px">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap">
              <div>
                <strong>Appearance Theme</strong>
                <div class="form-hint">Saved as a local UI preference only</div>
              </div>
              <div class="profile-switcher">
                <button type="button" class="switcher-pill ${state.theme === 'dark' ? 'active' : ''}" data-set-theme="dark">Dark Charcoal</button>
                <button type="button" class="switcher-pill ${state.theme === 'light' ? 'active' : ''}" data-set-theme="light">Light Paper</button>
              </div>
            </div>
          </div>

          <div class="surface-inset" style="padding:14px">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px">
              <div>
                <strong>Cross-Device Cloud Sync (Supabase)</strong>
                <div class="form-hint">${lastSync ? `Last synced: ${escapeHtml(new Date(lastSync).toLocaleString())}` : 'Syncs desktop and phone via your Supabase project'}</div>
              </div>
              <span class="badge ${cloudSync && cloudSync.isConfigured() ? 'badge-complete' : 'badge-unrecorded'}">
                ${cloudSync && cloudSync.isConfigured() ? 'Configured' : 'Needs URL'}
              </span>
            </div>
            <div class="form-grid" style="gap:10px">
              <div class="form-field">
                <label for="cloud-sync-url-input" class="form-label">Supabase Project URL</label>
                <input id="cloud-sync-url-input" type="url" class="form-input" placeholder="https://your-project.supabase.co" value="${escapeHtml(syncCfg.url)}">
              </div>
              <div class="form-field">
                <label for="cloud-sync-key-input" class="form-label">Publishable Key (never use sb_secret_)</label>
                <input id="cloud-sync-key-input" type="text" class="form-input" placeholder="sb_publishable_..." value="${escapeHtml(syncCfg.key)}">
              </div>
              <p id="cloud-sync-error" class="form-error hidden" role="alert"></p>
              <div class="view-actions">
                <button type="button" class="btn btn-primary btn-sm" id="cloud-sync-save-btn">Save &amp; Sync Now</button>
                <button type="button" class="btn btn-secondary btn-sm" id="cloud-sync-copy-sql-btn">Copy SQL Schema</button>
              </div>
            </div>
          </div>

          <div class="surface-inset" style="padding:14px">
            <strong>Quick Actions</strong>
            <div class="view-actions" style="margin-top:10px">
              <button type="button" class="btn btn-secondary btn-sm" id="settings-cats-btn">Manage ${escapeHtml(getActiveUserDisplayName(activeUserId))}'s Categories</button>
              <button type="button" class="btn btn-secondary btn-sm" id="settings-backups-btn">Data &amp; Backups</button>
              <button type="button" class="btn btn-ghost btn-sm" id="settings-welcome-btn">Workspace Welcome Screen</button>
            </div>
          </div>

          <div class="callout">
            <strong>Storage &amp; Privacy Disclosure:</strong>
            Financial records always save locally in <code>IndexedDB (couple_finance_tracker)</code> for offline speed.
            When a Supabase Project URL is configured, records also sync bidirectionally with your Supabase database across devices.
          </div>

          <div class="modal-footer">
            <button type="button" class="btn btn-primary" data-close-modal>Close</button>
          </div>
        `,
        (close) => {
          document.querySelectorAll('[data-set-theme]').forEach((btn) => {
            btn.addEventListener('click', () => {
              setTheme(btn.getAttribute('data-set-theme'));
              close();
              openSettingsModal();
            });
          });

          document.getElementById('cloud-sync-copy-sql-btn')?.addEventListener('click', async () => {
            if (!cloudSync) return;
            try {
              await navigator.clipboard.writeText(cloudSync.SCHEMA_SQL);
              showToast('SQL schema copied. Paste and run it in Supabase SQL Editor.', 'success');
            } catch (_) {
              showToast('Open supabase-schema.sql in the repository and run it in Supabase SQL Editor.', 'warning');
            }
          });

          document.getElementById('cloud-sync-save-btn')?.addEventListener('click', async (e) => {
            if (!cloudSync) return;
            const errEl = document.getElementById('cloud-sync-error');
            const urlVal = document.getElementById('cloud-sync-url-input').value;
            const keyVal = document.getElementById('cloud-sync-key-input').value;
            errEl.classList.add('hidden');
            const btn = e.currentTarget;
            btn.disabled = true;
            try {
              cloudSync.setConfig(urlVal, keyVal);
              if (!cloudSync.isConfigured()) {
                showToast('Cloud sync URL cleared. Keeping local IndexedDB only.', 'success');
                setStorageStatus('ready', 'IndexedDB Ready');
                close();
                return;
              }
              const res = await runCloudSync({ silent: false });
              if (res) {
                showToast('Synced local and Supabase records.', 'success');
                close();
                openSettingsModal();
              } else {
                errEl.textContent = 'Sync failed. Check your Project URL and run supabase-schema.sql first.';
                errEl.classList.remove('hidden');
              }
            } catch (err) {
              errEl.textContent = err.message || 'Invalid Supabase settings.';
              errEl.classList.remove('hidden');
            } finally {
              btn.disabled = false;
            }
          });

          document.getElementById('settings-cats-btn')?.addEventListener('click', () => {
            close();
            openCategoryManagerModal(activeUserId);
          });

          document.getElementById('settings-backups-btn')?.addEventListener('click', () => {
            close();
            selectNav('backups');
          });

          document.getElementById('settings-welcome-btn')?.addEventListener('click', () => {
            close();
            selectProfile('welcome');
          });
        }
      );
    }

    /* ======================================================================
       EVENT WIRING & INITIALIZATION
       ====================================================================== */
    function bindShellEvents() {
      document.querySelectorAll('[data-select-profile]').forEach((btn) => {
        btn.addEventListener('click', () => selectProfile(btn.getAttribute('data-select-profile')));
      });

      document.querySelectorAll('[data-switch-profile]').forEach((btn) => {
        btn.addEventListener('click', () => selectProfile(btn.getAttribute('data-switch-profile')));
      });

      document.querySelectorAll('[data-nav]').forEach((btn) => {
        btn.addEventListener('click', () => selectNav(btn.getAttribute('data-nav')));
      });

      document.getElementById('brand-home-btn')?.addEventListener('click', () => selectProfile('welcome'));
      document.getElementById('open-settings-btn')?.addEventListener('click', openSettingsModal);
      document.getElementById('welcome-theme-btn')?.addEventListener('click', () => {
        setTheme(state.theme === 'dark' ? 'light' : 'dark');
      });
      document.getElementById('welcome-open-backups-btn')?.addEventListener('click', () => {
        state.activeProfile = state.selectedIndividualUserId;
        state.activeView = 'backups';
        renderApp();
      });

      document.getElementById('prev-year-btn')?.addEventListener('click', () => {
        if (state.selectedYear > MIN_YEAR) selectPeriod(state.selectedYear - 1, state.selectedMonth);
      });

      document.getElementById('next-year-btn')?.addEventListener('click', () => {
        if (state.selectedYear < MAX_YEAR) selectPeriod(state.selectedYear + 1, state.selectedMonth);
      });

      dom.yearSelect?.addEventListener('change', (e) => {
        selectPeriod(Number(e.target.value), state.selectedMonth);
      });

      document.getElementById('jump-year-btn')?.addEventListener('click', openJumpYearModal);

      document.getElementById('jump-today-btn')?.addEventListener('click', () => {
        const now = getManilaDateParts();
        selectPeriod(now.year, now.month);
      });

      // Refresh automatically if another open tab in the same browser updates IndexedDB
      dataAccess.subscribeToTabUpdates(async () => {
        try {
          state.snapshot = await dataAccess.getAllData();
          renderApp();
        } catch (_) {}
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          runCloudSync({ silent: true });
        }
      });

      window.addEventListener('online', () => {
        runCloudSync({ silent: true });
      });
    }

    async function init() {
      bindShellEvents();
      setStorageStatus('saving', 'Opening local DB...');

      if (window.location.protocol === 'file:') {
        showFatalBanner(
          'Opened from local file path:',
          'IndexedDB works best over HTTPS (GitHub Pages) or localhost. Some browsers restrict storage persistence on file:// URLs.'
        );
      }

      try {
        await dataAccess.initializeDatabase();
        await refreshFromDatabase();
        setStorageStatus('ready', 'IndexedDB Ready');
        if (cloudSync && cloudSync.isConfigured()) {
          runCloudSync({ silent: true });
        }
      } catch (err) {
        state.dbReady = false;
        setStorageStatus('error', 'Database Unavailable');
        showFatalBanner(
          'Local database unavailable:',
          err && err.message ? err.message : 'Could not open IndexedDB in this browser.'
        );
        renderApp();
      }
    }

    return {
      init,
      state,
      refreshFromDatabase
    };
  }

  root.OurFinances = root.OurFinances || {};
  root.OurFinances.ui = {
    createAppController
  };
})(window);
