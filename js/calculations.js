(function (root, factory) {
  const constants =
    (root.OurFinances && root.OurFinances.constants) ||
    (typeof require === 'function' ? require('./constants.js') : null);
  const api = factory(constants);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.OurFinances = root.OurFinances || {};
  root.OurFinances.calculations = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants) {
  'use strict';

  const {
    MAX_SAFE_CENTAVOS,
    MIN_YEAR,
    MAX_YEAR,
    MONTH_NAMES,
    MONTH_SHORT,
    getPeriodKey
  } = constants;

  const phpFormatter = new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });

  /**
   * Formats integer centavos as Philippine peso string (e.g., ₱30,000.00 or -₱500.00).
   */
  function formatCentavos(centavos) {
    if (!Number.isFinite(centavos)) return '₱0.00';
    const safe = Math.trunc(centavos);
    const absFormatted = phpFormatter.format(Math.abs(safe) / 100);
    return safe < 0 ? `-${absFormatted}` : absFormatted;
  }

  /**
   * Converts integer centavos into an editable numeric string (without currency symbol).
   */
  function centavosToInputValue(centavos) {
    if (!Number.isSafeInteger(centavos)) return '';
    const whole = Math.floor(centavos / 100);
    const frac = centavos % 100;
    return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`;
  }

  /**
   * Parses a user-entered peso amount into exact integer centavos without floating-point drift.
   */
  function parsePesoToCentavos(rawValue, options = {}) {
    const { allowZero = true } = options;

    if (rawValue === null || rawValue === undefined) {
      return { ok: false, error: 'Please enter an amount.' };
    }

    let str;
    if (typeof rawValue === 'number') {
      if (!Number.isFinite(rawValue)) {
        return { ok: false, error: 'Amount must be a finite number.' };
      }
      if (rawValue < 0) {
        return { ok: false, error: 'Amount cannot be negative.' };
      }
      // Verify no excess fractional precision beyond centavos
      const scaled = rawValue * 100;
      if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
        return { ok: false, error: 'Amount may have at most 2 decimal places.' };
      }
      str = (Math.round(scaled) / 100).toFixed(2);
    } else {
      str = String(rawValue).trim();
    }

    if (!str) {
      return { ok: false, error: 'Please enter an amount.' };
    }

    // Strip optional leading peso symbol and spaces after it
    if (str.startsWith('₱')) {
      str = str.slice(1).trim();
    }

    if (!str) {
      return { ok: false, error: 'Please enter an amount.' };
    }

    if (str.startsWith('-')) {
      return { ok: false, error: 'Amount cannot be negative.' };
    }

    if (/[+eE]/.test(str)) {
      return { ok: false, error: 'Enter a standard peso amount without signs or exponents.' };
    }

    // Validate optional thousands grouping if commas are present
    let normalized = str;
    if (str.includes(',')) {
      if (!/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(str)) {
        return { ok: false, error: 'Check comma placement (e.g., 10,000.00).' };
      }
      normalized = str.replace(/,/g, '');
    }

    // Must be plain digits with optional 1 or 2 decimal places (no trailing dot or >2 decimals)
    if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
      return { ok: false, error: 'Enter a valid amount with up to 2 decimal places.' };
    }

    const parts = normalized.split('.');
    const wholePart = Number(parts[0]);
    const fracPart = parts[1] ? Number(parts[1].padEnd(2, '0')) : 0;
    const centavos = wholePart * 100 + fracPart;

    if (!Number.isSafeInteger(centavos) || centavos > MAX_SAFE_CENTAVOS) {
      return { ok: false, error: 'Amount exceeds the maximum supported value.' };
    }

    if (!allowZero && centavos === 0) {
      return { ok: false, error: 'Amount must be greater than ₱0.00.' };
    }

    return { ok: true, centavos };
  }

  /**
   * Validates an ISO calendar date string (YYYY-MM-DD) within supported year range.
   */
  function isValidIsoDate(dateStr) {
    if (typeof dateStr !== 'string') return false;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return false;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) {
      return false;
    }

    const utc = new Date(Date.UTC(year, month - 1, day));
    return (
      utc.getUTCFullYear() === year &&
      utc.getUTCMonth() === month - 1 &&
      utc.getUTCDate() === day
    );
  }

  function parseIsoDateParts(dateStr) {
    if (!isValidIsoDate(dateStr)) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    return { year: y, month: m, day: d };
  }

  function formatShortDate(dateStr) {
    const parts = parseIsoDateParts(dateStr);
    if (!parts) return dateStr || '';
    return `${MONTH_SHORT[parts.month - 1]} ${parts.day}`;
  }

  function formatFullDate(dateStr) {
    const parts = parseIsoDateParts(dateStr);
    if (!parts) return dateStr || '';
    return `${MONTH_SHORT[parts.month - 1]} ${parts.day}, ${parts.year}`;
  }

  function getMonthExpenses(expenses, userId, year, month) {
    const prefix = `${year}-${String(month).padStart(2, '0')}-`;
    return (expenses || []).filter(
      (exp) => exp.userId === userId && typeof exp.expenseDate === 'string' && exp.expenseDate.startsWith(prefix)
    );
  }

  /**
   * Computes a single user's financial summary for one calendar month.
   * Never clamps negative balances and never divides by zero.
   */
  function computeMonthSummary({ userId, year, month, monthlyRecord, expenses }) {
    const monthExpenses = getMonthExpenses(expenses, userId, year, month);
    const totalExpensesCentavos = monthExpenses.reduce((sum, exp) => sum + exp.amountCentavos, 0);
    const expenseCount = monthExpenses.length;

    const hasMonthlyRecord = Boolean(monthlyRecord && Number.isSafeInteger(monthlyRecord.incomeCentavos));
    const incomeCentavos = hasMonthlyRecord ? monthlyRecord.incomeCentavos : 0;
    const hasActivity = hasMonthlyRecord || expenseCount > 0;

    let status = 'unrecorded';
    if (hasActivity) {
      status = monthlyRecord && monthlyRecord.isComplete === true ? 'complete' : 'incomplete';
    }

    const remainingBalanceCentavos = incomeCentavos - totalExpensesCentavos;
    const monthlySavingsCentavos = incomeCentavos - totalExpensesCentavos;

    const savingsRate = incomeCentavos > 0 ? (monthlySavingsCentavos / incomeCentavos) * 100 : null;
    const spentPercent = incomeCentavos > 0 ? (totalExpensesCentavos / incomeCentavos) * 100 : null;
    const isShortfall = hasActivity && monthlySavingsCentavos < 0;

    return {
      id: getPeriodKey(userId, year, month),
      userId,
      year,
      month,
      monthName: MONTH_NAMES[month - 1],
      monthShort: MONTH_SHORT[month - 1],
      hasMonthlyRecord,
      hasActivity,
      status,
      isComplete: status === 'complete',
      incomeCentavos,
      totalExpensesCentavos,
      remainingBalanceCentavos,
      monthlySavingsCentavos,
      savingsRate,
      spentPercent,
      isShortfall,
      expenseCount,
      expenses: monthExpenses,
      updatedAt: monthlyRecord ? monthlyRecord.updatedAt : null
    };
  }

  /**
   * Computes all 12 month summaries for a user and year.
   */
  function computeYearMonthSummaries({ userId, year, monthlyRecords, expenses }) {
    const recordMap = new Map();
    for (const rec of monthlyRecords || []) {
      if (rec.userId === userId && rec.year === year) {
        recordMap.set(rec.month, rec);
      }
    }

    const summaries = [];
    for (let m = 1; m <= 12; m++) {
      summaries.push(
        computeMonthSummary({
          userId,
          year,
          month: m,
          monthlyRecord: recordMap.get(m) || null,
          expenses
        })
      );
    }
    return summaries;
  }

  /**
   * Aggregates an arbitrary list of month summaries while separating complete vs incomplete months.
   * Incomplete months are NEVER merged into finalized totals.
   */
  function aggregateMonthSummaries(monthSummaries) {
    const completeMonths = [];
    const incompleteMonths = [];
    const unrecordedMonths = [];

    for (const s of monthSummaries) {
      if (s.status === 'complete') completeMonths.push(s);
      else if (s.status === 'incomplete') incompleteMonths.push(s);
      else unrecordedMonths.push(s);
    }

    const completeIncomeCentavos = completeMonths.reduce((sum, s) => sum + s.incomeCentavos, 0);
    const completeExpensesCentavos = completeMonths.reduce((sum, s) => sum + s.totalExpensesCentavos, 0);
    const completeSavingsCentavos = completeMonths.reduce((sum, s) => sum + s.monthlySavingsCentavos, 0);

    const completeCount = completeMonths.length;
    const averageMonthlySavingsCentavos =
      completeCount > 0 ? Math.round(completeSavingsCentavos / completeCount) : null;
    const averageMonthlySpendingCentavos =
      completeCount > 0 ? Math.round(completeExpensesCentavos / completeCount) : null;
    const completeSavingsRate =
      completeIncomeCentavos > 0 ? (completeSavingsCentavos / completeIncomeCentavos) * 100 : null;

    let highestSavingMonth = null;
    let lowestSavingMonth = null;
    for (const s of completeMonths) {
      if (!highestSavingMonth || s.monthlySavingsCentavos > highestSavingMonth.monthlySavingsCentavos) {
        highestSavingMonth = s;
      }
      if (!lowestSavingMonth || s.monthlySavingsCentavos < lowestSavingMonth.monthlySavingsCentavos) {
        lowestSavingMonth = s;
      }
    }

    // Provisional totals include both complete and incomplete months (never presented as finalized)
    const activeMonths = [...completeMonths, ...incompleteMonths];
    const provisionalIncomeCentavos = activeMonths.reduce((sum, s) => sum + s.incomeCentavos, 0);
    const provisionalExpensesCentavos = activeMonths.reduce((sum, s) => sum + s.totalExpensesCentavos, 0);
    const provisionalSavingsCentavos = activeMonths.reduce((sum, s) => sum + s.monthlySavingsCentavos, 0);

    return {
      totalMonthCount: monthSummaries.length,
      completeMonths,
      incompleteMonths,
      unrecordedMonths,
      completeCount,
      incompleteCount: incompleteMonths.length,
      unrecordedCount: unrecordedMonths.length,
      completeIncomeCentavos,
      completeExpensesCentavos,
      completeSavingsCentavos,
      completeSavingsRate,
      averageMonthlySavingsCentavos,
      averageMonthlySpendingCentavos,
      highestSavingMonth,
      lowestSavingMonth,
      provisionalMonthCount: activeMonths.length,
      provisionalIncomeCentavos,
      provisionalExpensesCentavos,
      provisionalSavingsCentavos
    };
  }

  /**
   * Computes category totals, percentages, transaction counts, and highlights for an expense list.
   */
  function computeCategoryBreakdown(expenses, categoriesMap) {
    const totalExpensesCentavos = (expenses || []).reduce((sum, e) => sum + e.amountCentavos, 0);
    const groups = new Map();
    let largestExpense = null;

    for (const exp of expenses || []) {
      if (!largestExpense || exp.amountCentavos > largestExpense.amountCentavos) {
        largestExpense = exp;
      }
      const existing = groups.get(exp.categoryId) || {
        categoryId: exp.categoryId,
        name: (categoriesMap && categoriesMap.get(exp.categoryId)?.name) || 'Uncategorized',
        isArchived: Boolean(categoriesMap && categoriesMap.get(exp.categoryId)?.isArchived),
        totalCentavos: 0,
        count: 0
      };
      existing.totalCentavos += exp.amountCentavos;
      existing.count += 1;
      groups.set(exp.categoryId, existing);
    }

    const categories = Array.from(groups.values())
      .map((item) => ({
        ...item,
        percentage: totalExpensesCentavos > 0 ? (item.totalCentavos / totalExpensesCentavos) * 100 : 0
      }))
      .sort((a, b) => b.totalCentavos - a.totalCentavos || b.count - a.count || a.name.localeCompare(b.name));

    let mostFrequentCategory = null;
    for (const item of categories) {
      if (
        !mostFrequentCategory ||
        item.count > mostFrequentCategory.count ||
        (item.count === mostFrequentCategory.count && item.totalCentavos > mostFrequentCategory.totalCentavos)
      ) {
        mostFrequentCategory = item;
      }
    }

    return {
      transactionCount: (expenses || []).length,
      totalExpensesCentavos,
      largestExpense,
      mostFrequentCategory,
      categories
    };
  }

  /**
   * Computes custom date range metrics without silently prorating monthly income.
   */
  function computeCustomDateRangeSummary({ userId, startDate, endDate, monthlyRecords, expenses }) {
    if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
      return { ok: false, error: 'Please select valid start and end dates.' };
    }
    if (endDate < startDate) {
      return { ok: false, error: 'End date cannot be earlier than start date.' };
    }

    const filteredExpenses = (expenses || [])
      .filter((e) => e.userId === userId && e.expenseDate >= startDate && e.expenseDate <= endDate)
      .sort((a, b) => b.expenseDate.localeCompare(a.expenseDate));

    const rangeExpensesCentavos = filteredExpenses.reduce((sum, e) => sum + e.amountCentavos, 0);

    // Enumerate every calendar month touched by [startDate .. endDate]
    const startParts = parseIsoDateParts(startDate);
    const endParts = parseIsoDateParts(endDate);
    const touchedSummaries = [];

    let curY = startParts.year;
    let curM = startParts.month;
    while (curY < endParts.year || (curY === endParts.year && curM <= endParts.month)) {
      const key = getPeriodKey(userId, curY, curM);
      const rec = (monthlyRecords || []).find((r) => r.id === key) || null;
      touchedSummaries.push(
        computeMonthSummary({
          userId,
          year: curY,
          month: curM,
          monthlyRecord: rec,
          expenses
        })
      );
      curM += 1;
      if (curM > 12) {
        curM = 1;
        curY += 1;
      }
    }

    return {
      ok: true,
      startDate,
      endDate,
      filteredExpenses,
      rangeExpensesCentavos,
      touchedSummaries,
      touchedAggregate: aggregateMonthSummaries(touchedSummaries)
    };
  }

  /**
   * Aggregates Ali and Centein summaries for a single month without altering underlying records.
   */
  function computeCombinedMonthSummary(aliSummary, centeinSummary) {
    const aliSavingsCentavos = aliSummary.monthlySavingsCentavos;
    const centeinSavingsCentavos = centeinSummary.monthlySavingsCentavos;
    const combinedSavingsCentavos = aliSavingsCentavos + centeinSavingsCentavos;
    const combinedIncomeCentavos = aliSummary.incomeCentavos + centeinSummary.incomeCentavos;
    const combinedExpensesCentavos = aliSummary.totalExpensesCentavos + centeinSummary.totalExpensesCentavos;

    let status = 'unrecorded';
    if (aliSummary.status === 'complete' && centeinSummary.status === 'complete') {
      status = 'complete';
    } else if (aliSummary.hasActivity || centeinSummary.hasActivity) {
      status = 'partial';
    }

    const combinedSavingsRate =
      combinedIncomeCentavos > 0 ? (combinedSavingsCentavos / combinedIncomeCentavos) * 100 : null;

    return {
      year: aliSummary.year,
      month: aliSummary.month,
      monthName: aliSummary.monthName,
      monthShort: aliSummary.monthShort,
      ali: aliSummary,
      centein: centeinSummary,
      aliSavingsCentavos,
      centeinSavingsCentavos,
      combinedSavingsCentavos,
      combinedIncomeCentavos,
      combinedExpensesCentavos,
      combinedSavingsRate,
      status,
      isComplete: status === 'complete'
    };
  }

  function computeCombinedYearSummaries({ year, monthlyRecords, expenses }) {
    const aliMonths = computeYearMonthSummaries({ userId: 'ali', year, monthlyRecords, expenses });
    const centeinMonths = computeYearMonthSummaries({ userId: 'centein', year, monthlyRecords, expenses });
    return aliMonths.map((aliMonth, idx) => computeCombinedMonthSummary(aliMonth, centeinMonths[idx]));
  }

  function aggregateCombinedSummaries(combinedSummaries) {
    const completeMonths = combinedSummaries.filter((m) => m.status === 'complete');
    const partialMonths = combinedSummaries.filter((m) => m.status === 'partial');
    const unrecordedMonths = combinedSummaries.filter((m) => m.status === 'unrecorded');

    const completeAliSavingsCentavos = completeMonths.reduce((s, m) => s + m.aliSavingsCentavos, 0);
    const completeCenteinSavingsCentavos = completeMonths.reduce((s, m) => s + m.centeinSavingsCentavos, 0);
    const completeCombinedSavingsCentavos = completeMonths.reduce((s, m) => s + m.combinedSavingsCentavos, 0);
    const completeCombinedIncomeCentavos = completeMonths.reduce((s, m) => s + m.combinedIncomeCentavos, 0);
    const completeCombinedExpensesCentavos = completeMonths.reduce((s, m) => s + m.combinedExpensesCentavos, 0);

    const activeMonths = [...completeMonths, ...partialMonths];
    const provisionalCombinedSavingsCentavos = activeMonths.reduce((s, m) => s + m.combinedSavingsCentavos, 0);
    const provisionalCombinedIncomeCentavos = activeMonths.reduce((s, m) => s + m.combinedIncomeCentavos, 0);
    const provisionalCombinedExpensesCentavos = activeMonths.reduce((s, m) => s + m.combinedExpensesCentavos, 0);

    return {
      completeMonths,
      partialMonths,
      unrecordedMonths,
      completeCount: completeMonths.length,
      partialCount: partialMonths.length,
      unrecordedCount: unrecordedMonths.length,
      completeAliSavingsCentavos,
      completeCenteinSavingsCentavos,
      completeCombinedSavingsCentavos,
      completeCombinedIncomeCentavos,
      completeCombinedExpensesCentavos,
      completeSavingsRate:
        completeCombinedIncomeCentavos > 0
          ? (completeCombinedSavingsCentavos / completeCombinedIncomeCentavos) * 100
          : null,
      provisionalMonthCount: activeMonths.length,
      provisionalCombinedSavingsCentavos,
      provisionalCombinedIncomeCentavos,
      provisionalCombinedExpensesCentavos
    };
  }

  /**
   * Computes available years dynamically from current Manila year, default base year, and stored data.
   */
  function getAvailableYears(monthlyRecords, expenses, currentManilaYear, selectedYear) {
    const years = new Set([constants.DEFAULT_BASE_YEAR, currentManilaYear, currentManilaYear + 1]);
    if (Number.isInteger(selectedYear)) {
      years.add(selectedYear);
    }
    for (const rec of monthlyRecords || []) {
      if (Number.isInteger(rec.year)) years.add(rec.year);
    }
    for (const exp of expenses || []) {
      const parts = parseIsoDateParts(exp.expenseDate);
      if (parts) years.add(parts.year);
    }
    return Array.from(years).sort((a, b) => a - b);
  }

  return {
    formatCentavos,
    centavosToInputValue,
    parsePesoToCentavos,
    isValidIsoDate,
    parseIsoDateParts,
    formatShortDate,
    formatFullDate,
    getMonthExpenses,
    computeMonthSummary,
    computeYearMonthSummaries,
    aggregateMonthSummaries,
    computeCategoryBreakdown,
    computeCustomDateRangeSummary,
    computeCombinedMonthSummary,
    computeCombinedYearSummaries,
    aggregateCombinedSummaries,
    getAvailableYears
  };
});
