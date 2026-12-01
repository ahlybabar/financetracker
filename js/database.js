(function (root) {
  'use strict';

  const { DB_NAME, DB_VERSION } = root.OurFinances.constants;

  class DatabaseError extends Error {
    constructor(code, message, cause = null) {
      super(message);
      this.name = 'DatabaseError';
      this.code = code;
      this.cause = cause;
    }
  }

  const STORE_NAMES = Object.freeze({
    USERS: 'users',
    MONTHLY_RECORDS: 'monthlyRecords',
    CATEGORIES: 'categories',
    EXPENSES: 'expenses',
    SAVINGS_TRANSACTIONS: 'savingsTransactions'
  });

  let openPromise = null;
  let cachedDb = null;

  function isIndexedDBAvailable() {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  }

  function mapError(err, fallbackCode = 'TRANSACTION_FAILED') {
    if (err instanceof DatabaseError) return err;
    const name = err && err.name ? err.name : '';
    if (name === 'QuotaExceededError') {
      return new DatabaseError(
        'QUOTA',
        'Browser storage is full. Export a JSON backup and free up device space before adding more records.',
        err
      );
    }
    if (name === 'ConstraintError') {
      return new DatabaseError(
        'CONSTRAINT',
        'A duplicate record constraint prevented this operation.',
        err
      );
    }
    if (name === 'AbortError') {
      return new DatabaseError(
        'ABORTED',
        'The local database transaction was aborted before completion.',
        err
      );
    }
    return new DatabaseError(
      fallbackCode,
      (err && err.message) || 'Local IndexedDB operation failed.',
      err
    );
  }

  function applySchemaUpgrades(db) {
    if (!db.objectStoreNames.contains(STORE_NAMES.USERS)) {
      db.createObjectStore(STORE_NAMES.USERS, { keyPath: 'id' });
    }

    if (!db.objectStoreNames.contains(STORE_NAMES.MONTHLY_RECORDS)) {
      const monthly = db.createObjectStore(STORE_NAMES.MONTHLY_RECORDS, { keyPath: 'id' });
      monthly.createIndex('by_userId', 'userId', { unique: false });
      monthly.createIndex('by_user_year', ['userId', 'year'], { unique: false });
      monthly.createIndex('by_user_year_month', ['userId', 'year', 'month'], { unique: true });
    }

    if (!db.objectStoreNames.contains(STORE_NAMES.CATEGORIES)) {
      const categories = db.createObjectStore(STORE_NAMES.CATEGORIES, { keyPath: 'id' });
      categories.createIndex('by_userId', 'userId', { unique: false });
      categories.createIndex('by_user_normalizedName', ['userId', 'normalizedName'], { unique: true });
    }

    if (!db.objectStoreNames.contains(STORE_NAMES.EXPENSES)) {
      const expenses = db.createObjectStore(STORE_NAMES.EXPENSES, { keyPath: 'id' });
      expenses.createIndex('by_userId', 'userId', { unique: false });
      expenses.createIndex('by_categoryId', 'categoryId', { unique: false });
      expenses.createIndex('by_expenseDate', 'expenseDate', { unique: false });
      expenses.createIndex('by_user_expenseDate', ['userId', 'expenseDate'], { unique: false });
    }

    if (!db.objectStoreNames.contains(STORE_NAMES.SAVINGS_TRANSACTIONS)) {
      const savingsTx = db.createObjectStore(STORE_NAMES.SAVINGS_TRANSACTIONS, { keyPath: 'id' });
      savingsTx.createIndex('by_userId', 'userId', { unique: false });
      savingsTx.createIndex('by_transactionDate', 'transactionDate', { unique: false });
      savingsTx.createIndex('by_user_transactionDate', ['userId', 'transactionDate'], { unique: false });
    }
  }

  function openDatabase() {
    if (!isIndexedDBAvailable()) {
      return Promise.reject(
        new DatabaseError(
          'UNAVAILABLE',
          'IndexedDB is unavailable in this browser or private browsing mode. Financial records cannot be persisted.'
        )
      );
    }

    if (cachedDb) {
      return Promise.resolve(cachedDb);
    }

    if (openPromise) {
      return openPromise;
    }

    openPromise = new Promise((resolve, reject) => {
      let request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        openPromise = null;
        reject(mapError(err, 'UNAVAILABLE'));
        return;
      }

      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        applySchemaUpgrades(db);
      };

      request.onblocked = () => {
        openPromise = null;
        reject(
          new DatabaseError(
            'BLOCKED',
            'Database upgrade is blocked by another open tab of OUR FINANCES. Please close other tabs and reload.'
          )
        );
      };

      request.onerror = (event) => {
        openPromise = null;
        reject(
          mapError(
            event.target.error,
            'UNAVAILABLE'
          )
        );
      };

      request.onsuccess = (event) => {
        const db = event.target.result;
        cachedDb = db;

        db.onversionchange = () => {
          db.close();
          cachedDb = null;
          openPromise = null;
        };

        db.onclose = () => {
          cachedDb = null;
          openPromise = null;
        };

        resolve(db);
      };
    });

    return openPromise;
  }

  /**
   * Executes a database transaction and resolves ONLY after tx.oncomplete fires.
   * Uses synchronous request callbacks inside work(stores, done) so Safari/WebKit
   * never suffers TransactionInactiveError from interleaved microtasks.
   */
  function runTransaction(storeNames, mode, work) {
    return openDatabase().then(
      (db) =>
        new Promise((resolve, reject) => {
          let tx;
          try {
            tx = db.transaction(storeNames, mode);
          } catch (err) {
            reject(mapError(err, 'TRANSACTION_FAILED'));
            return;
          }

          let resultValue = undefined;
          let customError = null;
          let settled = false;

          const stores = {};
          const list = Array.isArray(storeNames) ? storeNames : [storeNames];
          for (const name of list) {
            stores[name] = tx.objectStore(name);
          }

          const abortWith = (err) => {
            if (settled) return;
            customError = mapError(err);
            try {
              tx.abort();
            } catch (_) {
              settled = true;
              reject(customError);
            }
          };

          tx.oncomplete = () => {
            if (settled) return;
            settled = true;
            if (customError) {
              reject(customError);
            } else {
              resolve(resultValue);
            }
          };

          tx.onerror = (event) => {
            if (settled) return;
            settled = true;
            reject(customError || mapError(event.target.error || tx.error));
          };

          tx.onabort = () => {
            if (settled) return;
            settled = true;
            reject(customError || mapError(tx.error, 'ABORTED'));
          };

          try {
            work(
              stores,
              (val) => {
                resultValue = val;
              },
              abortWith,
              tx
            );
          } catch (err) {
            abortWith(err);
          }
        })
    );
  }

  function closeDatabaseConnection() {
    if (cachedDb) {
      cachedDb.close();
      cachedDb = null;
    }
    openPromise = null;
  }

  root.OurFinances = root.OurFinances || {};
  root.OurFinances.database = {
    STORE_NAMES,
    DatabaseError,
    isIndexedDBAvailable,
    openDatabase,
    runTransaction,
    closeDatabaseConnection
  };
})(window);
