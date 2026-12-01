(function (root) {
  'use strict';

  const {
    DEFAULT_USERS,
    ALI_DEFAULT_CATEGORIES,
    CENTEIN_STARTER_CATEGORIES,
    STORAGE_KEYS,
    getPeriodKey,
    normalizeCategoryName,
    generateId
  } = root.OurFinances.constants;

  const {
    STORE_NAMES,
    DatabaseError,
    runTransaction
  } = root.OurFinances.database;

  const {
    isValidIsoDate,
    parsePesoToCentavos
  } = root.OurFinances.calculations;

  const CHANNEL_NAME = 'couple_finance_tracker_sync';
  let broadcastChannel = null;

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      broadcastChannel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch (_) {
    broadcastChannel = null;
  }

  function notifyOtherTabs(reason) {
    if (!broadcastChannel) return;
    try {
      broadcastChannel.postMessage({ type: 'DATA_UPDATED', reason, timestamp: Date.now() });
    } catch (_) {}
  }

  function subscribeToTabUpdates(callback) {
    if (!broadcastChannel) return () => {};
    const handler = (event) => {
      if (event && event.data && event.data.type === 'DATA_UPDATED') {
        callback(event.data);
      }
    };
    broadcastChannel.addEventListener('message', handler);
    return () => broadcastChannel.removeEventListener('message', handler);
  }

  function isValidUserId(userId) {
    return userId === 'ali' || userId === 'centein';
  }

  /**
   * Idempotently seeds Ali and Centein user profiles and Ali's initial suggested categories.
   * Safe across repeated reloads; never duplicates users or overwrites renamed/archived categories,
   * and never copies Ali's categories into Centein's profile.
   */
  function initializeDatabase() {
    return runTransaction([STORE_NAMES.USERS, STORE_NAMES.CATEGORIES], 'readwrite', (stores, setResult, abortWith) => {
      const now = new Date().toISOString();
      const usersStore = stores[STORE_NAMES.USERS];
      const catStore = stores[STORE_NAMES.CATEGORIES];

      const getAliReq = usersStore.get('ali');
      const getCenteinReq = usersStore.get('centein');

      let aliRecord = null;
      let centeinRecord = null;
      let checked = 0;

      const finishUsersCheck = () => {
        checked += 1;
        if (checked < 2) return;

        const isFirstAliSetup = !aliRecord;

        if (!aliRecord) {
          usersStore.put({
            id: DEFAULT_USERS[0].id,
            name: DEFAULT_USERS[0].name,
            createdAt: now,
            updatedAt: now
          });
        }

        if (!centeinRecord) {
          usersStore.put({
            id: DEFAULT_USERS[1].id,
            name: DEFAULT_USERS[1].name,
            createdAt: now,
            updatedAt: now
          });
        }

        // Seed Ali's suggested categories only when Ali is created for the first time
        // (or if Ali has zero categories and no prior setup existed).
        if (isFirstAliSetup) {
          const idx = catStore.index('by_userId');
          const countReq = idx.count('ali');
          countReq.onsuccess = () => {
            if (countReq.result === 0) {
              ALI_DEFAULT_CATEGORIES.forEach((catName) => {
                const normalizedName = normalizeCategoryName(catName);
                const deterministicId = `cat_ali_${normalizedName.replace(/[^a-z0-9]+/g, '_')}`;
                catStore.put({
                  id: deterministicId,
                  userId: 'ali',
                  name: catName,
                  normalizedName,
                  isArchived: false,
                  createdAt: now,
                  updatedAt: now
                });
              });
            }
            setResult({ initialized: true, firstRun: true });
          };
          countReq.onerror = (e) => abortWith(e.target.error);
        } else {
          setResult({ initialized: true, firstRun: false });
        }
      };

      getAliReq.onsuccess = (e) => {
        aliRecord = e.target.result || null;
        finishUsersCheck();
      };
      getAliReq.onerror = (e) => abortWith(e.target.error);

      getCenteinReq.onsuccess = (e) => {
        centeinRecord = e.target.result || null;
        finishUsersCheck();
      };
      getCenteinReq.onerror = (e) => abortWith(e.target.error);
    });
  }

  /**
   * Loads a consistent snapshot of all financial object stores from IndexedDB.
   */
  function getAllData() {
    const allStores = [
      STORE_NAMES.USERS,
      STORE_NAMES.MONTHLY_RECORDS,
      STORE_NAMES.CATEGORIES,
      STORE_NAMES.EXPENSES,
      STORE_NAMES.SAVINGS_TRANSACTIONS
    ];

    return runTransaction(allStores, 'readonly', (stores, setResult, abortWith) => {
      const snapshot = {};
      let pending = allStores.length;

      for (const name of allStores) {
        const req = stores[name].getAll();
        req.onsuccess = (e) => {
          snapshot[name] = e.target.result || [];
          pending -= 1;
          if (pending === 0) {
            setResult(snapshot);
          }
        };
        req.onerror = (e) => abortWith(e.target.error);
      }
    });
  }

  /**
   * Inserts or updates a user's monthly income for a single (userId, year, month).
   * Preserves createdAt and isComplete status.
   */
  function upsertMonthlyIncome(userId, year, month, rawIncome) {
    if (!isValidUserId(userId)) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid user profile.'));
    }
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid year or month.'));
    }
    const parsed = parsePesoToCentavos(rawIncome, { allowZero: true });
    if (!parsed.ok) {
      return Promise.reject(new DatabaseError('VALIDATION', parsed.error));
    }

    const id = getPeriodKey(userId, year, month);
    const now = new Date().toISOString();

    return runTransaction([STORE_NAMES.MONTHLY_RECORDS], 'readwrite', (stores, setResult, abortWith) => {
      const store = stores[STORE_NAMES.MONTHLY_RECORDS];
      const getReq = store.get(id);

      getReq.onsuccess = (e) => {
        const existing = e.target.result;
        const record = {
          id,
          userId,
          year,
          month,
          incomeCentavos: parsed.centavos,
          isComplete: existing ? Boolean(existing.isComplete) : false,
          createdAt: existing ? existing.createdAt : now,
          updatedAt: now
        };
        const putReq = store.put(record);
        putReq.onsuccess = () => setResult(record);
        putReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      getReq.onerror = (e) => abortWith(e.target.error);
    }).then((record) => {
      notifyOtherTabs('monthlyIncome');
      return record;
    });
  }

  /**
   * Marks a month as reviewed & complete, or reopens it as incomplete.
   */
  function setMonthCompleteStatus(userId, year, month, isComplete) {
    if (!isValidUserId(userId)) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid user profile.'));
    }
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid year or month.'));
    }

    const id = getPeriodKey(userId, year, month);
    const now = new Date().toISOString();

    return runTransaction([STORE_NAMES.MONTHLY_RECORDS], 'readwrite', (stores, setResult, abortWith) => {
      const store = stores[STORE_NAMES.MONTHLY_RECORDS];
      const getReq = store.get(id);

      getReq.onsuccess = (e) => {
        const existing = e.target.result;
        const record = {
          id,
          userId,
          year,
          month,
          incomeCentavos: existing && Number.isSafeInteger(existing.incomeCentavos) ? existing.incomeCentavos : 0,
          isComplete: Boolean(isComplete),
          createdAt: existing ? existing.createdAt : now,
          updatedAt: now
        };
        const putReq = store.put(record);
        putReq.onsuccess = () => setResult(record);
        putReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      getReq.onerror = (e) => abortWith(e.target.error);
    }).then((record) => {
      notifyOtherTabs('monthStatus');
      return record;
    });
  }

  /**
   * Adds a new category for a specific user (preventing duplicate normalized names).
   */
  function addCategory(userId, rawName) {
    if (!isValidUserId(userId)) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid user profile.'));
    }
    const cleanName = String(rawName || '').trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Category name is required.'));
    }
    if (cleanName.length > 60) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Category name must be 60 characters or fewer.'));
    }

    const normalizedName = normalizeCategoryName(cleanName);
    const now = new Date().toISOString();
    const record = {
      id: generateId(`cat_${userId}`),
      userId,
      name: cleanName,
      normalizedName,
      isArchived: false,
      createdAt: now,
      updatedAt: now
    };

    return runTransaction([STORE_NAMES.CATEGORIES], 'readwrite', (stores, setResult, abortWith) => {
      const store = stores[STORE_NAMES.CATEGORIES];
      const idx = store.index('by_user_normalizedName');
      const dupReq = idx.get([userId, normalizedName]);

      dupReq.onsuccess = (e) => {
        if (e.target.result) {
          abortWith(new DatabaseError('VALIDATION', `Category "${cleanName}" already exists for this profile.`));
          return;
        }
        const addReq = store.add(record);
        addReq.onsuccess = () => setResult(record);
        addReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      dupReq.onerror = (e) => abortWith(e.target.error);
    }).then((created) => {
      notifyOtherTabs('category');
      return created;
    });
  }

  /**
   * Renames an existing category without breaking historical expense links.
   */
  function renameCategory(categoryId, userId, newRawName) {
    if (!isValidUserId(userId)) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid user profile.'));
    }
    const cleanName = String(newRawName || '').trim().replace(/\s+/g, ' ');
    if (!cleanName) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Category name cannot be empty.'));
    }
    if (cleanName.length > 60) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Category name must be 60 characters or fewer.'));
    }
    const normalizedName = normalizeCategoryName(cleanName);
    const now = new Date().toISOString();

    return runTransaction([STORE_NAMES.CATEGORIES], 'readwrite', (stores, setResult, abortWith) => {
      const store = stores[STORE_NAMES.CATEGORIES];
      const getReq = store.get(categoryId);

      getReq.onsuccess = (e) => {
        const existing = e.target.result;
        if (!existing || existing.userId !== userId) {
          abortWith(new DatabaseError('NOT_FOUND', 'Category not found for this profile.'));
          return;
        }

        const idx = store.index('by_user_normalizedName');
        const dupReq = idx.get([userId, normalizedName]);
        dupReq.onsuccess = (dupEv) => {
          const dup = dupEv.target.result;
          if (dup && dup.id !== categoryId) {
            abortWith(new DatabaseError('VALIDATION', `Another category named "${cleanName}" already exists.`));
            return;
          }
          const updated = {
            ...existing,
            name: cleanName,
            normalizedName,
            updatedAt: now
          };
          const putReq = store.put(updated);
          putReq.onsuccess = () => setResult(updated);
          putReq.onerror = (errEv) => abortWith(errEv.target.error);
        };
        dupReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      getReq.onerror = (e) => abortWith(e.target.error);
    }).then((updated) => {
      notifyOtherTabs('category');
      return updated;
    });
  }

  function toggleArchiveCategory(categoryId, userId, isArchived) {
    if (!isValidUserId(userId)) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid user profile.'));
    }
    const now = new Date().toISOString();

    return runTransaction([STORE_NAMES.CATEGORIES], 'readwrite', (stores, setResult, abortWith) => {
      const store = stores[STORE_NAMES.CATEGORIES];
      const getReq = store.get(categoryId);

      getReq.onsuccess = (e) => {
        const existing = e.target.result;
        if (!existing || existing.userId !== userId) {
          abortWith(new DatabaseError('NOT_FOUND', 'Category not found for this profile.'));
          return;
        }
        const updated = {
          ...existing,
          isArchived: Boolean(isArchived),
          updatedAt: now
        };
        const putReq = store.put(updated);
        putReq.onsuccess = () => setResult(updated);
        putReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      getReq.onerror = (e) => abortWith(e.target.error);
    }).then((updated) => {
      notifyOtherTabs('category');
      return updated;
    });
  }

  /**
   * Optional user-initiated helper for Centein to add neutral starter categories.
   * Never invoked automatically and never copies Ali's categories.
   */
  function addStarterCategoriesForCentein() {
    const now = new Date().toISOString();
    return runTransaction([STORE_NAMES.CATEGORIES], 'readwrite', (stores, setResult, abortWith) => {
      const store = stores[STORE_NAMES.CATEGORIES];
      const idx = store.index('by_userId');
      const req = idx.getAll('centein');

      req.onsuccess = (e) => {
        const existing = e.target.result || [];
        const existingNames = new Set(existing.map((c) => c.normalizedName));
        let added = 0;

        for (const catName of CENTEIN_STARTER_CATEGORIES) {
          const normalizedName = normalizeCategoryName(catName);
          if (!existingNames.has(normalizedName)) {
            store.put({
              id: generateId('cat_centein'),
              userId: 'centein',
              name: catName,
              normalizedName,
              isArchived: false,
              createdAt: now,
              updatedAt: now
            });
            added += 1;
          }
        }
        setResult({ added });
      };
      req.onerror = (e) => abortWith(e.target.error);
    }).then((res) => {
      notifyOtherTabs('category');
      return res;
    });
  }

  function validateExpenseFields({ userId, categoryId, description, rawAmount, expenseDate }) {
    if (!isValidUserId(userId)) {
      return { ok: false, error: 'Invalid user profile.' };
    }
    if (!categoryId || typeof categoryId !== 'string') {
      return { ok: false, error: 'Please select a category.' };
    }
    const cleanDescription = String(description || '').trim().replace(/\s+/g, ' ');
    if (cleanDescription.length > 140) {
      return { ok: false, error: 'Description must be 140 characters or fewer.' };
    }
    const parsedAmount = parsePesoToCentavos(rawAmount, { allowZero: false });
    if (!parsedAmount.ok) {
      return { ok: false, error: parsedAmount.error };
    }
    if (!isValidIsoDate(expenseDate)) {
      return { ok: false, error: 'Please enter a valid expense date.' };
    }
    return {
      ok: true,
      data: {
        userId,
        categoryId,
        description: cleanDescription,
        amountCentavos: parsedAmount.centavos,
        expenseDate: expenseDate.trim()
      }
    };
  }

  function addExpense(fields) {
    const check = validateExpenseFields(fields);
    if (!check.ok) {
      return Promise.reject(new DatabaseError('VALIDATION', check.error));
    }
    const clean = check.data;
    const now = new Date().toISOString();
    const record = {
      id: generateId(`exp_${clean.userId}`),
      userId: clean.userId,
      categoryId: clean.categoryId,
      description: clean.description,
      amountCentavos: clean.amountCentavos,
      expenseDate: clean.expenseDate,
      createdAt: now,
      updatedAt: now
    };

    return runTransaction([STORE_NAMES.CATEGORIES, STORE_NAMES.EXPENSES], 'readwrite', (stores, setResult, abortWith) => {
      const catReq = stores[STORE_NAMES.CATEGORIES].get(clean.categoryId);
      catReq.onsuccess = (e) => {
        const cat = e.target.result;
        if (!cat || cat.userId !== clean.userId) {
          abortWith(new DatabaseError('VALIDATION', 'Selected category does not belong to this profile.'));
          return;
        }
        const addReq = stores[STORE_NAMES.EXPENSES].add(record);
        addReq.onsuccess = () => setResult(record);
        addReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      catReq.onerror = (e) => abortWith(e.target.error);
    }).then((created) => {
      notifyOtherTabs('expense');
      return created;
    });
  }

  function updateExpense(expenseId, fields) {
    const check = validateExpenseFields(fields);
    if (!check.ok) {
      return Promise.reject(new DatabaseError('VALIDATION', check.error));
    }
    const clean = check.data;
    const now = new Date().toISOString();

    return runTransaction([STORE_NAMES.CATEGORIES, STORE_NAMES.EXPENSES], 'readwrite', (stores, setResult, abortWith) => {
      const expStore = stores[STORE_NAMES.EXPENSES];
      const getExpReq = expStore.get(expenseId);

      getExpReq.onsuccess = (e) => {
        const existing = e.target.result;
        if (!existing || existing.userId !== clean.userId) {
          abortWith(new DatabaseError('NOT_FOUND', 'Expense record not found for this profile.'));
          return;
        }

        const catReq = stores[STORE_NAMES.CATEGORIES].get(clean.categoryId);
        catReq.onsuccess = (catEv) => {
          const cat = catEv.target.result;
          if (!cat || cat.userId !== clean.userId) {
            abortWith(new DatabaseError('VALIDATION', 'Selected category does not belong to this profile.'));
            return;
          }
          const updated = {
            ...existing,
            categoryId: clean.categoryId,
            description: clean.description,
            amountCentavos: clean.amountCentavos,
            expenseDate: clean.expenseDate,
            updatedAt: now
          };
          const putReq = expStore.put(updated);
          putReq.onsuccess = () => setResult(updated);
          putReq.onerror = (errEv) => abortWith(errEv.target.error);
        };
        catReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      getExpReq.onerror = (e) => abortWith(e.target.error);
    }).then((updated) => {
      notifyOtherTabs('expense');
      return updated;
    });
  }

  function getDeletedExpenseTombstones() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DELETED_EXPENSES);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function recordDeletedExpenseTombstone(expenseId, deletedAtIso) {
    try {
      const map = getDeletedExpenseTombstones();
      map[expenseId] = deletedAtIso;
      localStorage.setItem(STORAGE_KEYS.DELETED_EXPENSES, JSON.stringify(map));
    } catch (_) {}
  }

  function clearDeletedExpenseTombstone(expenseId) {
    try {
      const map = getDeletedExpenseTombstones();
      if (Object.prototype.hasOwnProperty.call(map, expenseId)) {
        delete map[expenseId];
        localStorage.setItem(STORAGE_KEYS.DELETED_EXPENSES, JSON.stringify(map));
      }
    } catch (_) {}
  }

  function deleteExpense(expenseId, userId) {
    if (!isValidUserId(userId)) {
      return Promise.reject(new DatabaseError('VALIDATION', 'Invalid user profile.'));
    }

    return runTransaction([STORE_NAMES.EXPENSES], 'readwrite', (stores, setResult, abortWith) => {
      const expStore = stores[STORE_NAMES.EXPENSES];
      const getReq = expStore.get(expenseId);
      getReq.onsuccess = (e) => {
        const existing = e.target.result;
        if (!existing || existing.userId !== userId) {
          abortWith(new DatabaseError('NOT_FOUND', 'Expense record not found for this profile.'));
          return;
        }
        const delReq = expStore.delete(expenseId);
        delReq.onsuccess = () => setResult({ deletedId: expenseId });
        delReq.onerror = (errEv) => abortWith(errEv.target.error);
      };
      getReq.onerror = (e) => abortWith(e.target.error);
    }).then((res) => {
      recordDeletedExpenseTombstone(expenseId, new Date().toISOString());
      notifyOtherTabs('expense');
      return res;
    });
  }

  /**
   * Atomically applies remote changes pulled from Cloud Sync into IndexedDB.
   * Only writes the computed delta without clearing local-only records.
   */
  function importMergedSyncData({
    usersToPut = [],
    monthlyRecordsToPut = [],
    categoriesToPut = [],
    expensesToPut = [],
    expenseIdsToDelete = []
  }) {
    const allStores = [
      STORE_NAMES.USERS,
      STORE_NAMES.MONTHLY_RECORDS,
      STORE_NAMES.CATEGORIES,
      STORE_NAMES.EXPENSES
    ];

    return runTransaction(allStores, 'readwrite', (stores, setResult) => {
      for (const user of usersToPut) {
        stores[STORE_NAMES.USERS].put(user);
      }
      for (const rec of monthlyRecordsToPut) {
        stores[STORE_NAMES.MONTHLY_RECORDS].put(rec);
      }
      for (const cat of categoriesToPut) {
        stores[STORE_NAMES.CATEGORIES].put(cat);
      }
      for (const exp of expensesToPut) {
        stores[STORE_NAMES.EXPENSES].put(exp);
        clearDeletedExpenseTombstone(exp.id);
      }
      for (const delId of expenseIdsToDelete) {
        stores[STORE_NAMES.EXPENSES].delete(delId);
        clearDeletedExpenseTombstone(delId);
      }
      setResult({
        usersUpdated: usersToPut.length,
        monthlyRecordsUpdated: monthlyRecordsToPut.length,
        categoriesUpdated: categoriesToPut.length,
        expensesUpdated: expensesToPut.length,
        expensesDeleted: expenseIdsToDelete.length
      });
    }).then((res) => {
      notifyOtherTabs('cloudSync');
      return res;
    });
  }

  /**
   * Executes a validated backup import atomically inside a single readwrite transaction.
   * mode: 'replace' | 'merge'
   */
  function applyBackupImport({ mode, payload, mergePlan }) {
    if (mode !== 'replace' && mode !== 'merge') {
      return Promise.reject(new DatabaseError('VALIDATION', 'Unsupported import mode.'));
    }

    const allStores = [
      STORE_NAMES.USERS,
      STORE_NAMES.MONTHLY_RECORDS,
      STORE_NAMES.CATEGORIES,
      STORE_NAMES.EXPENSES,
      STORE_NAMES.SAVINGS_TRANSACTIONS
    ];

    return runTransaction(allStores, 'readwrite', (stores, setResult, abortWith) => {
      if (mode === 'replace') {
        let cleared = 0;
        const onStoreCleared = () => {
          cleared += 1;
          if (cleared < allStores.length) return;

          for (const user of payload.data.users) {
            stores[STORE_NAMES.USERS].put(user);
          }
          for (const rec of payload.data.monthlyRecords) {
            stores[STORE_NAMES.MONTHLY_RECORDS].put(rec);
          }
          for (const cat of payload.data.categories) {
            stores[STORE_NAMES.CATEGORIES].put(cat);
          }
          for (const exp of payload.data.expenses) {
            stores[STORE_NAMES.EXPENSES].put(exp);
          }
          for (const stx of payload.data.savingsTransactions) {
            stores[STORE_NAMES.SAVINGS_TRANSACTIONS].put(stx);
          }
          setResult({
            mode: 'replace',
            importedUsers: payload.data.users.length,
            importedMonthlyRecords: payload.data.monthlyRecords.length,
            importedCategories: payload.data.categories.length,
            importedExpenses: payload.data.expenses.length,
            importedSavingsTransactions: payload.data.savingsTransactions.length
          });
        };

        for (const name of allStores) {
          const clr = stores[name].clear();
          clr.onsuccess = onStoreCleared;
          clr.onerror = (e) => abortWith(e.target.error);
        }
        return;
      }

      // Merge mode: insert only non-conflicting records; never silently overwrite existing local data.
      for (const user of mergePlan.usersToAdd) {
        stores[STORE_NAMES.USERS].put(user);
      }
      for (const cat of mergePlan.categoriesToAdd) {
        stores[STORE_NAMES.CATEGORIES].put(cat);
      }
      for (const rec of mergePlan.monthlyRecordsToAdd) {
        stores[STORE_NAMES.MONTHLY_RECORDS].put(rec);
      }
      for (const exp of mergePlan.expensesToAdd) {
        stores[STORE_NAMES.EXPENSES].put(exp);
      }
      for (const stx of mergePlan.savingsTransactionsToAdd) {
        stores[STORE_NAMES.SAVINGS_TRANSACTIONS].put(stx);
      }

      setResult({
        mode: 'merge',
        addedUsers: mergePlan.usersToAdd.length,
        addedCategories: mergePlan.categoriesToAdd.length,
        addedMonthlyRecords: mergePlan.monthlyRecordsToAdd.length,
        addedExpenses: mergePlan.expensesToAdd.length,
        addedSavingsTransactions: mergePlan.savingsTransactionsToAdd.length,
        skippedConflicts: mergePlan.skippedCounts
      });
    }).then((res) => {
      notifyOtherTabs('backupRestore');
      return res;
    });
  }

  root.OurFinances = root.OurFinances || {};
  root.OurFinances.dataAccess = {
    initializeDatabase,
    getAllData,
    upsertMonthlyIncome,
    setMonthCompleteStatus,
    addCategory,
    renameCategory,
    toggleArchiveCategory,
    addStarterCategoriesForCentein,
    addExpense,
    updateExpense,
    deleteExpense,
    applyBackupImport,
    importMergedSyncData,
    getDeletedExpenseTombstones,
    clearDeletedExpenseTombstone,
    subscribeToTabUpdates
  };
})(window);
