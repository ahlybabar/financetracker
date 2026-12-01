(function (root, factory) {
  const constants =
    (root.OurFinances && root.OurFinances.constants) ||
    (typeof require === 'function' ? require('./constants.js') : null);
  const dataAccess = (root.OurFinances && root.OurFinances.dataAccess) || null;
  const api = factory(constants, dataAccess);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.OurFinances = root.OurFinances || {};
  root.OurFinances.cloudSync = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants, dataAccess) {
  'use strict';

  const { SUPABASE_CONFIG, STORAGE_KEYS } = constants;

  const TABLES = Object.freeze({
    USERS: 'of_users',
    MONTHLY_RECORDS: 'of_monthly_records',
    CATEGORIES: 'of_categories',
    EXPENSES: 'of_expenses'
  });

  const SCHEMA_SQL = `create table if not exists public.of_users (
  id text primary key,
  name text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.of_monthly_records (
  id text primary key,
  user_id text not null,
  year integer not null,
  month integer not null,
  income_centavos bigint not null,
  is_complete boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.of_categories (
  id text primary key,
  user_id text not null,
  name text not null,
  normalized_name text not null,
  is_archived boolean not null default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists public.of_expenses (
  id text primary key,
  user_id text not null,
  category_id text not null,
  description text not null default '',
  amount_centavos bigint not null,
  expense_date text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  deleted_at timestamptz null
);

alter table public.of_users enable row level security;
alter table public.of_monthly_records enable row level security;
alter table public.of_categories enable row level security;
alter table public.of_expenses enable row level security;

drop policy if exists "of_users_anon_all" on public.of_users;
create policy "of_users_anon_all" on public.of_users for all to anon using (true) with check (true);
drop policy if exists "of_monthly_records_anon_all" on public.of_monthly_records;
create policy "of_monthly_records_anon_all" on public.of_monthly_records for all to anon using (true) with check (true);
drop policy if exists "of_categories_anon_all" on public.of_categories;
create policy "of_categories_anon_all" on public.of_categories for all to anon using (true) with check (true);
drop policy if exists "of_expenses_anon_all" on public.of_expenses;
create policy "of_expenses_anon_all" on public.of_expenses for all to anon using (true) with check (true);`;

  function safeGetStorage(key) {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (_) {
      return null;
    }
  }

  function safeSetStorage(key, value) {
    try {
      if (typeof localStorage !== 'undefined') {
        if (value === null || value === undefined || value === '') {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, String(value));
        }
      }
    } catch (_) {}
  }

  function normalizeSupabaseUrl(raw) {
    return String(raw || '').trim().replace(/\/+$/, '');
  }

  function getConfig() {
    const storedUrl = safeGetStorage(STORAGE_KEYS.SUPABASE_URL);
    const storedKey = safeGetStorage(STORAGE_KEYS.SUPABASE_KEY);
    return {
      url: normalizeSupabaseUrl(storedUrl || SUPABASE_CONFIG.DEFAULT_URL),
      key: String(storedKey || SUPABASE_CONFIG.DEFAULT_PUBLISHABLE_KEY || '').trim()
    };
  }

  function setConfig(url, key) {
    const cleanUrl = normalizeSupabaseUrl(url);
    const cleanKey = String(key || '').trim();
    if (cleanUrl && !/^https:\/\/[a-z0-9.-]+$/i.test(cleanUrl)) {
      throw new Error('Supabase URL must start with https:// (for example, https://your-project.supabase.co).');
    }
    if (cleanKey.startsWith('sb_secret_')) {
      throw new Error('Never use a secret key (sb_secret_...) in the browser. Use your sb_publishable_... key only.');
    }
    safeSetStorage(STORAGE_KEYS.SUPABASE_URL, cleanUrl);
    if (cleanKey) {
      safeSetStorage(STORAGE_KEYS.SUPABASE_KEY, cleanKey);
    } else {
      safeSetStorage(STORAGE_KEYS.SUPABASE_KEY, '');
    }
    return getConfig();
  }

  function isConfigured() {
    const { url, key } = getConfig();
    return Boolean(url && key);
  }

  function getLastSyncAt() {
    return safeGetStorage(STORAGE_KEYS.LAST_SYNC_AT) || null;
  }

  function buildHeaders(key, extra = {}) {
    const headers = {
      apikey: key,
      'Content-Type': 'application/json',
      ...extra
    };
    // Modern sb_publishable_ keys must NOT be sent in Authorization: Bearer.
    if (key.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${key}`;
    }
    return headers;
  }

  function toMs(iso) {
    const ms = Date.parse(iso || '');
    return Number.isFinite(ms) ? ms : 0;
  }

  function userToRemote(u) {
    return {
      id: u.id,
      name: u.name,
      created_at: u.createdAt,
      updated_at: u.updatedAt
    };
  }

  function userFromRemote(r) {
    return {
      id: r.id,
      name: r.name,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  function monthlyToRemote(m) {
    return {
      id: m.id,
      user_id: m.userId,
      year: Number(m.year),
      month: Number(m.month),
      income_centavos: Number(m.incomeCentavos),
      is_complete: Boolean(m.isComplete),
      created_at: m.createdAt,
      updated_at: m.updatedAt
    };
  }

  function monthlyFromRemote(r) {
    return {
      id: r.id,
      userId: r.user_id,
      year: Number(r.year),
      month: Number(r.month),
      incomeCentavos: Number(r.income_centavos),
      isComplete: Boolean(r.is_complete),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  function categoryToRemote(c) {
    return {
      id: c.id,
      user_id: c.userId,
      name: c.name,
      normalized_name: c.normalizedName,
      is_archived: Boolean(c.isArchived),
      created_at: c.createdAt,
      updated_at: c.updatedAt
    };
  }

  function categoryFromRemote(r) {
    return {
      id: r.id,
      userId: r.user_id,
      name: r.name,
      normalizedName: r.normalized_name,
      isArchived: Boolean(r.is_archived),
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  function expenseToRemote(e, deletedAt = null) {
    return {
      id: e.id,
      user_id: e.userId,
      category_id: e.categoryId,
      description: e.description || '',
      amount_centavos: Number(e.amountCentavos),
      expense_date: e.expenseDate,
      created_at: e.createdAt,
      updated_at: e.updatedAt,
      deleted_at: deletedAt
    };
  }

  function expenseFromRemote(r) {
    return {
      id: r.id,
      userId: r.user_id,
      categoryId: r.category_id,
      description: r.description || '',
      amountCentavos: Number(r.amount_centavos),
      expenseDate: r.expense_date,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  /**
   * Computes a conflict-safe bidirectional merge plan between local IndexedDB state
   * (including expense deletion tombstones) and remote Supabase table rows.
   */
  function reconcileSyncSnapshots(localSnapshot, remoteRows, localTombstones = {}) {
    const push = {
      users: [],
      monthlyRecords: [],
      categories: [],
      expenses: []
    };

    const pull = {
      usersToPut: [],
      monthlyRecordsToPut: [],
      categoriesToPut: [],
      expensesToPut: [],
      expenseIdsToDelete: []
    };

    // 1. Users
    const localUsers = new Map((localSnapshot.users || []).map((u) => [u.id, u]));
    const remoteUsers = new Map((remoteRows.users || []).map((r) => [r.id, r]));
    for (const id of new Set([...localUsers.keys(), ...remoteUsers.keys()])) {
      const loc = localUsers.get(id);
      const rem = remoteUsers.get(id);
      if (loc && !rem) {
        push.users.push(userToRemote(loc));
      } else if (!loc && rem) {
        pull.usersToPut.push(userFromRemote(rem));
      } else if (loc && rem) {
        const lMs = toMs(loc.updatedAt);
        const rMs = toMs(rem.updated_at);
        if (lMs > rMs && loc.createdAt !== loc.updatedAt) {
          push.users.push(userToRemote(loc));
        } else if (rMs > lMs && rem.name !== loc.name) {
          pull.usersToPut.push(userFromRemote(rem));
        }
      }
    }

    // 2. Monthly Records
    const localMonths = new Map((localSnapshot.monthlyRecords || []).map((m) => [m.id, m]));
    const remoteMonths = new Map((remoteRows.monthlyRecords || []).map((r) => [r.id, r]));
    for (const id of new Set([...localMonths.keys(), ...remoteMonths.keys()])) {
      const loc = localMonths.get(id);
      const rem = remoteMonths.get(id);
      if (loc && !rem) {
        push.monthlyRecords.push(monthlyToRemote(loc));
      } else if (!loc && rem) {
        pull.monthlyRecordsToPut.push(monthlyFromRemote(rem));
      } else if (loc && rem) {
        const lMs = toMs(loc.updatedAt);
        const rMs = toMs(rem.updated_at);
        if (lMs > rMs) {
          push.monthlyRecords.push(monthlyToRemote(loc));
        } else if (rMs > lMs) {
          pull.monthlyRecordsToPut.push(monthlyFromRemote(rem));
        }
      }
    }

    // 3. Categories (protect untouched deterministic Ali defaults on fresh devices)
    const localCats = new Map((localSnapshot.categories || []).map((c) => [c.id, c]));
    const remoteCats = new Map((remoteRows.categories || []).map((r) => [r.id, r]));
    for (const id of new Set([...localCats.keys(), ...remoteCats.keys()])) {
      const loc = localCats.get(id);
      const rem = remoteCats.get(id);
      if (loc && !rem) {
        push.categories.push(categoryToRemote(loc));
      } else if (!loc && rem) {
        pull.categoriesToPut.push(categoryFromRemote(rem));
      } else if (loc && rem) {
        const isUntouchedSeed = id.startsWith('cat_ali_') && loc.createdAt === loc.updatedAt;
        const lMs = toMs(loc.updatedAt);
        const rMs = toMs(rem.updated_at);
        if (isUntouchedSeed) {
          if (
            rem.name !== loc.name ||
            Boolean(rem.is_archived) !== Boolean(loc.isArchived) ||
            rem.normalized_name !== loc.normalizedName
          ) {
            pull.categoriesToPut.push(categoryFromRemote(rem));
          }
        } else if (lMs > rMs) {
          push.categories.push(categoryToRemote(loc));
        } else if (rMs > lMs) {
          pull.categoriesToPut.push(categoryFromRemote(rem));
        }
      }
    }

    // 4. Expenses + Deletion Tombstones
    const localExps = new Map((localSnapshot.expenses || []).map((e) => [e.id, e]));
    const remoteExps = new Map((remoteRows.expenses || []).map((r) => [r.id, r]));
    const allExpIds = new Set([
      ...localExps.keys(),
      ...remoteExps.keys(),
      ...Object.keys(localTombstones || {})
    ]);

    for (const id of allExpIds) {
      const loc = localExps.get(id);
      const rem = remoteExps.get(id);
      const tombIso = localTombstones ? localTombstones[id] : null;
      const tombMs = tombIso ? toMs(tombIso) : 0;

      if (loc && !rem) {
        if (!tombIso || toMs(loc.updatedAt) > tombMs) {
          push.expenses.push(expenseToRemote(loc, null));
        }
      } else if (!loc && rem) {
        if (rem.deleted_at) {
          continue;
        }
        if (tombIso && tombMs >= toMs(rem.updated_at)) {
          push.expenses.push(expenseToRemote(expenseFromRemote(rem), tombIso));
        } else {
          pull.expensesToPut.push(expenseFromRemote(rem));
        }
      } else if (loc && rem) {
        const lMs = toMs(loc.updatedAt);
        if (rem.deleted_at) {
          const rDelMs = toMs(rem.deleted_at);
          if (rDelMs >= lMs) {
            pull.expenseIdsToDelete.push(id);
          } else {
            push.expenses.push(expenseToRemote(loc, null));
          }
        } else {
          const rMs = toMs(rem.updated_at);
          if (lMs > rMs) {
            push.expenses.push(expenseToRemote(loc, null));
          } else if (rMs > lMs) {
            pull.expensesToPut.push(expenseFromRemote(rem));
          }
        }
      }
    }

    return { push, pull };
  }

  async function supabaseSelectAll(url, key, table) {
    const res = await fetch(`${url}/rest/v1/${table}?select=*`, {
      method: 'GET',
      headers: buildHeaders(key)
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase read failed (${table}, HTTP ${res.status}): ${text || res.statusText}`);
    }
    return res.json();
  }

  async function supabaseUpsertRows(url, key, table, rows) {
    if (!rows || rows.length === 0) return;
    const res = await fetch(`${url}/rest/v1/${table}`, {
      method: 'POST',
      headers: buildHeaders(key, {
        Prefer: 'resolution=merge-duplicates,return=minimal'
      }),
      body: JSON.stringify(rows)
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Supabase write failed (${table}, HTTP ${res.status}): ${text || res.statusText}`);
    }
  }

  let syncInFlight = null;
  let pushTimer = null;

  async function syncNow() {
    if (!dataAccess) {
      throw new Error('Local dataAccess is not available.');
    }
    const { url, key } = getConfig();
    if (!url || !key) {
      return { skipped: true, reason: 'not_configured' };
    }

    if (syncInFlight) return syncInFlight;

    syncInFlight = (async () => {
      const [users, monthlyRecords, categories, expenses] = await Promise.all([
        supabaseSelectAll(url, key, TABLES.USERS),
        supabaseSelectAll(url, key, TABLES.MONTHLY_RECORDS),
        supabaseSelectAll(url, key, TABLES.CATEGORIES),
        supabaseSelectAll(url, key, TABLES.EXPENSES)
      ]);

      const localSnapshot = await dataAccess.getAllData();
      const tombstones = dataAccess.getDeletedExpenseTombstones();
      const { push, pull } = reconcileSyncSnapshots(
        localSnapshot,
        { users, monthlyRecords, categories, expenses },
        tombstones
      );

      await Promise.all([
        supabaseUpsertRows(url, key, TABLES.USERS, push.users),
        supabaseUpsertRows(url, key, TABLES.MONTHLY_RECORDS, push.monthlyRecords),
        supabaseUpsertRows(url, key, TABLES.CATEGORIES, push.categories),
        supabaseUpsertRows(url, key, TABLES.EXPENSES, push.expenses)
      ]);

      const hasPullChanges =
        pull.usersToPut.length > 0 ||
        pull.monthlyRecordsToPut.length > 0 ||
        pull.categoriesToPut.length > 0 ||
        pull.expensesToPut.length > 0 ||
        pull.expenseIdsToDelete.length > 0;

      if (hasPullChanges) {
        await dataAccess.importMergedSyncData(pull);
      }

      const nowIso = new Date().toISOString();
      safeSetStorage(STORAGE_KEYS.LAST_SYNC_AT, nowIso);

      return {
        skipped: false,
        pushed: {
          users: push.users.length,
          monthlyRecords: push.monthlyRecords.length,
          categories: push.categories.length,
          expenses: push.expenses.length
        },
        pulled: {
          users: pull.usersToPut.length,
          monthlyRecords: pull.monthlyRecordsToPut.length,
          categories: pull.categoriesToPut.length,
          expenses: pull.expensesToPut.length,
          expensesDeleted: pull.expenseIdsToDelete.length
        },
        changedLocal: hasPullChanges,
        syncedAt: nowIso
      };
    })();

    try {
      return await syncInFlight;
    } finally {
      syncInFlight = null;
    }
  }

  function scheduleSync(callbacks = {}) {
    if (!isConfigured()) return;
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(async () => {
      pushTimer = null;
      if (callbacks.onStart) callbacks.onStart();
      try {
        const res = await syncNow();
        if (callbacks.onSuccess) callbacks.onSuccess(res);
      } catch (err) {
        if (callbacks.onError) callbacks.onError(err);
      }
    }, 350);
  }

  return {
    TABLES,
    SCHEMA_SQL,
    getConfig,
    setConfig,
    isConfigured,
    getLastSyncAt,
    reconcileSyncSnapshots,
    syncNow,
    scheduleSync
  };
});
