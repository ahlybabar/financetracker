(function (root, factory) {
  const constants =
    (root.OurFinances && root.OurFinances.constants) ||
    (typeof require === 'function' ? require('./constants.js') : null);
  const calculations =
    (root.OurFinances && root.OurFinances.calculations) ||
    (typeof require === 'function' ? require('./calculations.js') : null);
  const api = factory(constants, calculations);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.OurFinances = root.OurFinances || {};
  root.OurFinances.backupRestore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants, calculations) {
  'use strict';

  const {
    APP_NAME,
    BACKUP_FORMAT,
    BACKUP_SCHEMA_VERSION,
    TIMEZONE,
    MIN_YEAR,
    MAX_YEAR,
    MAX_SAFE_CENTAVOS,
    MONTH_NAMES,
    getManilaDateParts,
    getPeriodKey,
    normalizeCategoryName
  } = constants;

  const { isValidIsoDate, formatCentavos } = calculations;

  function buildBackupPayload(snapshot) {
    return {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appName: APP_NAME,
      exportedAt: new Date().toISOString(),
      timezone: TIMEZONE,
      data: {
        users: Array.isArray(snapshot.users) ? snapshot.users : [],
        monthlyRecords: Array.isArray(snapshot.monthlyRecords) ? snapshot.monthlyRecords : [],
        categories: Array.isArray(snapshot.categories) ? snapshot.categories : [],
        expenses: Array.isArray(snapshot.expenses) ? snapshot.expenses : [],
        savingsTransactions: Array.isArray(snapshot.savingsTransactions) ? snapshot.savingsTransactions : []
      }
    };
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function triggerJsonBackupDownload(snapshot) {
    const payload = buildBackupPayload(snapshot);
    const jsonText = JSON.stringify(payload, null, 2);
    const datePart = getManilaDateParts().isoDate;
    const filename = `our-finances-backup-${datePart}.json`;
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    triggerDownload(blob, filename);
    return { filename, payload };
  }

  function isNonEmptyString(val) {
    return typeof val === 'string' && val.trim().length > 0;
  }

  /**
   * Validates an entire parsed or raw JSON backup before touching IndexedDB,
   * and calculates a conflict-safe merge plan against the current local snapshot.
   */
  function validateAndAnalyzeBackup(rawInput, currentSnapshot) {
    let parsed;
    if (typeof rawInput === 'string') {
      try {
        parsed = JSON.parse(rawInput);
      } catch (err) {
        return {
          ok: false,
          errors: [`Invalid JSON syntax: ${err.message}`]
        };
      }
    } else if (rawInput && typeof rawInput === 'object') {
      parsed = rawInput;
    } else {
      return { ok: false, errors: ['Backup content must be a valid JSON object.'] };
    }

    const errors = [];

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, errors: ['Backup root must be a JSON object.'] };
    }

    if (parsed.format !== BACKUP_FORMAT) {
      errors.push(`Unsupported backup format identifier. Expected "${BACKUP_FORMAT}".`);
    }

    if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
      errors.push(`Unsupported schemaVersion. Expected ${BACKUP_SCHEMA_VERSION}.`);
    }

    const data = parsed.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      errors.push('Missing or invalid "data" section in backup file.');
      return { ok: false, errors };
    }

    const requiredArrays = ['users', 'monthlyRecords', 'categories', 'expenses', 'savingsTransactions'];
    for (const key of requiredArrays) {
      if (!Array.isArray(data[key])) {
        errors.push(`Backup "data.${key}" must be an array.`);
      }
    }
    if (errors.length > 0) {
      return { ok: false, errors };
    }

    // 1. Validate users
    const userIds = new Set();
    const cleanUsers = [];
    for (let i = 0; i < data.users.length; i++) {
      const u = data.users[i];
      if (!u || typeof u !== 'object') {
        errors.push(`users[${i}] is not an object.`);
        continue;
      }
      if (u.id !== 'ali' && u.id !== 'centein') {
        errors.push(`users[${i}].id "${u.id}" is invalid; expected "ali" or "centein".`);
        continue;
      }
      if (userIds.has(u.id)) {
        errors.push(`Duplicate user id "${u.id}" in backup.`);
        continue;
      }
      if (!isNonEmptyString(u.name)) {
        errors.push(`users[${i}].name is required.`);
        continue;
      }
      userIds.add(u.id);
      cleanUsers.push({
        id: u.id,
        name: u.name.trim(),
        createdAt: isNonEmptyString(u.createdAt) ? u.createdAt : new Date().toISOString(),
        updatedAt: isNonEmptyString(u.updatedAt) ? u.updatedAt : new Date().toISOString()
      });
    }
    if (!userIds.has('ali') || !userIds.has('centein')) {
      errors.push('Backup must contain both "ali" and "centein" user records.');
    }

    // 2. Validate categories
    const catIds = new Set();
    const catById = new Map();
    const catNameKeys = new Set();
    const cleanCategories = [];
    for (let i = 0; i < data.categories.length; i++) {
      const c = data.categories[i];
      if (!c || typeof c !== 'object') {
        errors.push(`categories[${i}] is not an object.`);
        continue;
      }
      if (!isNonEmptyString(c.id)) {
        errors.push(`categories[${i}].id is required.`);
        continue;
      }
      if (catIds.has(c.id)) {
        errors.push(`Duplicate category id "${c.id}".`);
        continue;
      }
      if (!userIds.has(c.userId)) {
        errors.push(`categories[${i}].userId "${c.userId}" does not match a valid user.`);
        continue;
      }
      if (!isNonEmptyString(c.name)) {
        errors.push(`categories[${i}].name is required.`);
        continue;
      }
      const norm = normalizeCategoryName(c.name);
      const nameKey = `${c.userId}::${norm}`;
      if (catNameKeys.has(nameKey)) {
        errors.push(`Duplicate category name "${c.name}" for user "${c.userId}".`);
        continue;
      }
      if (typeof c.isArchived !== 'boolean') {
        errors.push(`categories[${i}].isArchived must be a boolean.`);
        continue;
      }
      catIds.add(c.id);
      catNameKeys.add(nameKey);
      const cleanCat = {
        id: c.id.trim(),
        userId: c.userId,
        name: c.name.trim().replace(/\s+/g, ' '),
        normalizedName: norm,
        isArchived: c.isArchived,
        createdAt: isNonEmptyString(c.createdAt) ? c.createdAt : new Date().toISOString(),
        updatedAt: isNonEmptyString(c.updatedAt) ? c.updatedAt : new Date().toISOString()
      };
      catById.set(cleanCat.id, cleanCat);
      cleanCategories.push(cleanCat);
    }

    // 3. Validate monthlyRecords
    const monthIds = new Set();
    const monthPeriodKeys = new Set();
    const cleanMonthlyRecords = [];
    for (let i = 0; i < data.monthlyRecords.length; i++) {
      const m = data.monthlyRecords[i];
      if (!m || typeof m !== 'object') {
        errors.push(`monthlyRecords[${i}] is not an object.`);
        continue;
      }
      if (!isNonEmptyString(m.id)) {
        errors.push(`monthlyRecords[${i}].id is required.`);
        continue;
      }
      if (monthIds.has(m.id)) {
        errors.push(`Duplicate monthlyRecords id "${m.id}".`);
        continue;
      }
      if (!userIds.has(m.userId)) {
        errors.push(`monthlyRecords[${i}].userId "${m.userId}" is invalid.`);
        continue;
      }
      if (!Number.isInteger(m.year) || m.year < MIN_YEAR || m.year > MAX_YEAR) {
        errors.push(`monthlyRecords[${i}].year "${m.year}" is out of range.`);
        continue;
      }
      if (!Number.isInteger(m.month) || m.month < 1 || m.month > 12) {
        errors.push(`monthlyRecords[${i}].month "${m.month}" must be between 1 and 12.`);
        continue;
      }
      const expectedKey = getPeriodKey(m.userId, m.year, m.month);
      if (m.id !== expectedKey) {
        errors.push(`monthlyRecords[${i}].id "${m.id}" does not match expected period key "${expectedKey}".`);
        continue;
      }
      if (monthPeriodKeys.has(expectedKey)) {
        errors.push(`Duplicate monthly record for ${expectedKey}.`);
        continue;
      }
      if (!Number.isSafeInteger(m.incomeCentavos) || m.incomeCentavos < 0 || m.incomeCentavos > MAX_SAFE_CENTAVOS) {
        errors.push(`monthlyRecords[${i}].incomeCentavos must be a non-negative integer.`);
        continue;
      }
      if (typeof m.isComplete !== 'boolean') {
        errors.push(`monthlyRecords[${i}].isComplete must be a boolean.`);
        continue;
      }
      monthIds.add(m.id);
      monthPeriodKeys.add(expectedKey);
      cleanMonthlyRecords.push({
        id: expectedKey,
        userId: m.userId,
        year: m.year,
        month: m.month,
        incomeCentavos: m.incomeCentavos,
        isComplete: m.isComplete,
        createdAt: isNonEmptyString(m.createdAt) ? m.createdAt : new Date().toISOString(),
        updatedAt: isNonEmptyString(m.updatedAt) ? m.updatedAt : new Date().toISOString()
      });
    }

    // 4. Validate expenses
    const expIds = new Set();
    const cleanExpenses = [];
    for (let i = 0; i < data.expenses.length; i++) {
      const e = data.expenses[i];
      if (!e || typeof e !== 'object') {
        errors.push(`expenses[${i}] is not an object.`);
        continue;
      }
      if (!isNonEmptyString(e.id)) {
        errors.push(`expenses[${i}].id is required.`);
        continue;
      }
      if (expIds.has(e.id)) {
        errors.push(`Duplicate expense id "${e.id}".`);
        continue;
      }
      if (!userIds.has(e.userId)) {
        errors.push(`expenses[${i}].userId "${e.userId}" is invalid.`);
        continue;
      }
      const refCat = catById.get(e.categoryId);
      if (!refCat) {
        errors.push(`expenses[${i}].categoryId "${e.categoryId}" references a missing category.`);
        continue;
      }
      if (refCat.userId !== e.userId) {
        errors.push(`expenses[${i}] belongs to "${e.userId}" but references category owned by "${refCat.userId}".`);
        continue;
      }
      if (typeof e.description !== 'string') {
        errors.push(`expenses[${i}].description must be a string.`);
        continue;
      }
      if (!Number.isSafeInteger(e.amountCentavos) || e.amountCentavos <= 0 || e.amountCentavos > MAX_SAFE_CENTAVOS) {
        errors.push(`expenses[${i}].amountCentavos must be a positive safe integer.`);
        continue;
      }
      if (!isValidIsoDate(e.expenseDate)) {
        errors.push(`expenses[${i}].expenseDate "${e.expenseDate}" is not a valid YYYY-MM-DD date.`);
        continue;
      }
      expIds.add(e.id);
      cleanExpenses.push({
        id: e.id.trim(),
        userId: e.userId,
        categoryId: e.categoryId.trim(),
        description: e.description.trim().replace(/\s+/g, ' '),
        amountCentavos: e.amountCentavos,
        expenseDate: e.expenseDate.trim(),
        createdAt: isNonEmptyString(e.createdAt) ? e.createdAt : new Date().toISOString(),
        updatedAt: isNonEmptyString(e.updatedAt) ? e.updatedAt : new Date().toISOString()
      });
    }

    // 5. Validate savingsTransactions
    const stxIds = new Set();
    const cleanSavingsTx = [];
    for (let i = 0; i < data.savingsTransactions.length; i++) {
      const st = data.savingsTransactions[i];
      if (!st || typeof st !== 'object') {
        errors.push(`savingsTransactions[${i}] is not an object.`);
        continue;
      }
      if (!isNonEmptyString(st.id)) {
        errors.push(`savingsTransactions[${i}].id is required.`);
        continue;
      }
      if (stxIds.has(st.id)) {
        errors.push(`Duplicate savingsTransaction id "${st.id}".`);
        continue;
      }
      if (!userIds.has(st.userId)) {
        errors.push(`savingsTransactions[${i}].userId "${st.userId}" is invalid.`);
        continue;
      }
      if (!Number.isSafeInteger(st.amountCentavos) || st.amountCentavos <= 0 || st.amountCentavos > MAX_SAFE_CENTAVOS) {
        errors.push(`savingsTransactions[${i}].amountCentavos must be a positive integer.`);
        continue;
      }
      if (!isNonEmptyString(st.transactionType)) {
        errors.push(`savingsTransactions[${i}].transactionType is required.`);
        continue;
      }
      if (!isValidIsoDate(st.transactionDate)) {
        errors.push(`savingsTransactions[${i}].transactionDate "${st.transactionDate}" is invalid.`);
        continue;
      }
      stxIds.add(st.id);
      cleanSavingsTx.push({
        id: st.id.trim(),
        userId: st.userId,
        amountCentavos: st.amountCentavos,
        transactionType: st.transactionType.trim(),
        description: typeof st.description === 'string' ? st.description.trim() : '',
        transactionDate: st.transactionDate.trim(),
        createdAt: isNonEmptyString(st.createdAt) ? st.createdAt : new Date().toISOString(),
        updatedAt: isNonEmptyString(st.updatedAt) ? st.updatedAt : new Date().toISOString()
      });
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors.slice(0, 12) };
    }

    const cleanPayload = {
      format: BACKUP_FORMAT,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appName: typeof parsed.appName === 'string' ? parsed.appName : APP_NAME,
      exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
      timezone: typeof parsed.timezone === 'string' ? parsed.timezone : TIMEZONE,
      data: {
        users: cleanUsers,
        monthlyRecords: cleanMonthlyRecords,
        categories: cleanCategories,
        expenses: cleanExpenses,
        savingsTransactions: cleanSavingsTx
      }
    };

    const mergePlan = computeMergePlan(cleanPayload, currentSnapshot);

    return {
      ok: true,
      payload: cleanPayload,
      counts: {
        users: cleanUsers.length,
        monthlyRecords: cleanMonthlyRecords.length,
        categories: cleanCategories.length,
        expenses: cleanExpenses.length,
        savingsTransactions: cleanSavingsTx.length
      },
      mergePlan
    };
  }

  /**
   * Computes non-destructive merge plan: existing local records are preserved and skipped on conflict.
   */
  function computeMergePlan(payload, currentSnapshot) {
    const existingUsers = new Set((currentSnapshot?.users || []).map((u) => u.id));
    const existingMonthlyIds = new Set((currentSnapshot?.monthlyRecords || []).map((r) => r.id));
    const existingCatById = new Map((currentSnapshot?.categories || []).map((c) => [c.id, c]));
    const existingCatByUserNorm = new Map(
      (currentSnapshot?.categories || []).map((c) => [`${c.userId}::${c.normalizedName}`, c])
    );
    const existingExpenseIds = new Set((currentSnapshot?.expenses || []).map((e) => e.id));
    const existingStxIds = new Set((currentSnapshot?.savingsTransactions || []).map((s) => s.id));

    const usersToAdd = [];
    let skippedUsers = 0;
    for (const u of payload.data.users) {
      if (existingUsers.has(u.id)) skippedUsers += 1;
      else usersToAdd.push(u);
    }

    const categoriesToAdd = [];
    const categoryIdRemap = new Map();
    let skippedCategories = 0;

    for (const cat of payload.data.categories) {
      const byId = existingCatById.get(cat.id);
      if (byId && byId.userId === cat.userId) {
        categoryIdRemap.set(cat.id, byId.id);
        skippedCategories += 1;
        continue;
      }
      const byName = existingCatByUserNorm.get(`${cat.userId}::${cat.normalizedName}`);
      if (byName) {
        categoryIdRemap.set(cat.id, byName.id);
        skippedCategories += 1;
        continue;
      }
      // If id collides across different users, generate a safe unique id
      const safeCat = existingCatById.has(cat.id)
        ? { ...cat, id: constants.generateId(`cat_${cat.userId}`) }
        : cat;
      if (safeCat.id !== cat.id) {
        categoryIdRemap.set(cat.id, safeCat.id);
      }
      categoriesToAdd.push(safeCat);
    }

    const monthlyRecordsToAdd = [];
    let skippedMonthlyRecords = 0;
    for (const rec of payload.data.monthlyRecords) {
      if (existingMonthlyIds.has(rec.id)) {
        skippedMonthlyRecords += 1;
      } else {
        monthlyRecordsToAdd.push(rec);
      }
    }

    const expensesToAdd = [];
    let skippedExpenses = 0;
    for (const exp of payload.data.expenses) {
      if (existingExpenseIds.has(exp.id)) {
        skippedExpenses += 1;
        continue;
      }
      const mappedCategoryId = categoryIdRemap.get(exp.categoryId) || exp.categoryId;
      expensesToAdd.push({
        ...exp,
        categoryId: mappedCategoryId
      });
    }

    const savingsTransactionsToAdd = [];
    let skippedSavingsTransactions = 0;
    for (const stx of payload.data.savingsTransactions) {
      if (existingStxIds.has(stx.id)) {
        skippedSavingsTransactions += 1;
      } else {
        savingsTransactionsToAdd.push(stx);
      }
    }

    return {
      usersToAdd,
      categoriesToAdd,
      monthlyRecordsToAdd,
      expensesToAdd,
      savingsTransactionsToAdd,
      skippedCounts: {
        users: skippedUsers,
        categories: skippedCategories,
        monthlyRecords: skippedMonthlyRecords,
        expenses: skippedExpenses,
        savingsTransactions: skippedSavingsTransactions
      }
    };
  }

  function escapeCsvCell(value, isNumeric = false) {
    let str = value === null || value === undefined ? '' : String(value);
    if (!isNumeric && /^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportMonthlyExpensesCsv({ userName, year, month, expenses, categoriesMap }) {
    const header = ['Date', 'Category', 'Description', 'Amount (PHP)', 'Formatted Amount'];
    const sorted = [...(expenses || [])].sort((a, b) => a.expenseDate.localeCompare(b.expenseDate));
    const rows = [header.map((h) => escapeCsvCell(h))];

    for (const exp of sorted) {
      const catName = (categoriesMap && categoriesMap.get(exp.categoryId)?.name) || 'Uncategorized';
      rows.push([
        escapeCsvCell(exp.expenseDate),
        escapeCsvCell(catName),
        escapeCsvCell(exp.description || ''),
        escapeCsvCell((exp.amountCentavos / 100).toFixed(2), true),
        escapeCsvCell(formatCentavos(exp.amountCentavos))
      ]);
    }

    const csvContent = rows.map((r) => r.join(',')).join('\r\n');
    const monthStr = String(month).padStart(2, '0');
    const safeUser = userName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const filename = `our-finances-${safeUser}-expenses-${year}-${monthStr}.csv`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, filename);
    return { filename, rowCount: sorted.length };
  }

  function exportAnnualSummaryCsv({ userName, year, monthSummaries }) {
    const header = ['Month', 'Status', 'Income (PHP)', 'Expenses (PHP)', 'Savings (PHP)', 'Savings Rate (%)'];
    const rows = [header.map((h) => escapeCsvCell(h))];

    for (const s of monthSummaries || []) {
      rows.push([
        escapeCsvCell(`${MONTH_NAMES[s.month - 1]} ${year}`),
        escapeCsvCell(s.status),
        escapeCsvCell((s.incomeCentavos / 100).toFixed(2), true),
        escapeCsvCell((s.totalExpensesCentavos / 100).toFixed(2), true),
        escapeCsvCell((s.monthlySavingsCentavos / 100).toFixed(2), true),
        escapeCsvCell(s.savingsRate === null ? 'N/A' : s.savingsRate.toFixed(2), s.savingsRate !== null)
      ]);
    }

    const csvContent = rows.map((r) => r.join(',')).join('\r\n');
    const safeUser = userName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const filename = `our-finances-${safeUser}-annual-${year}.csv`;
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    triggerDownload(blob, filename);
    return { filename };
  }

  return {
    buildBackupPayload,
    triggerJsonBackupDownload,
    validateAndAnalyzeBackup,
    exportMonthlyExpensesCsv,
    exportAnnualSummaryCsv
  };
});
