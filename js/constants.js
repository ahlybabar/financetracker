(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.OurFinances = root.OurFinances || {};
  root.OurFinances.constants = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const APP_NAME = 'OUR FINANCES';
  const COUPLE_DASHBOARD_NAME = 'OUR FINANCIAL JOURNEY';
  const DB_NAME = 'couple_finance_tracker';
  const DB_VERSION = 1;

  const BACKUP_FORMAT = 'our-finances-backup';
  const BACKUP_SCHEMA_VERSION = 1;
  const TIMEZONE = 'Asia/Manila';

  const MIN_YEAR = 1900;
  const MAX_YEAR = 2100;
  const DEFAULT_BASE_YEAR = 2026;
  const MAX_SAFE_CENTAVOS = 99999999999; // PHP 999,999,999.99

  const MONTH_NAMES = Object.freeze([
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ]);

  const MONTH_SHORT = Object.freeze([
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ]);

  const DEFAULT_USERS = Object.freeze([
    { id: 'ali', name: 'Ali' },
    { id: 'centein', name: 'Centein' }
  ]);

  // Seeded ONLY for Ali on initial database initialization.
  // Centein's categories remain strictly independent.
  const ALI_DEFAULT_CATEGORIES = Object.freeze([
    "Grandma's Allowance",
    'Groceries',
    'Gas',
    'Gym',
    'Girlfriend Dates',
    'Miscellaneous'
  ]);

  // Optional user-triggered neutral templates for Centein (never auto-seeded).
  const CENTEIN_STARTER_CATEGORIES = Object.freeze([
    'Food & Dining',
    'Transportation',
    'Personal Care',
    'Bills & Subscriptions',
    'Shopping',
    'Miscellaneous'
  ]);

  const CHART_PALETTE = Object.freeze([
    '#5B93D6',
    '#41A87C',
    '#D1876C',
    '#D89A42',
    '#79A7B8',
    '#9CA3AF',
    '#DC6B6B',
    '#7EB09B'
  ]);

  const SUPABASE_CONFIG = Object.freeze({
    DEFAULT_URL: '',
    DEFAULT_PUBLISHABLE_KEY: 'sb_publishable_5NfSiAJ6RTOFS9BqmPQiqA_qiyV5WNh'
  });

  const STORAGE_KEYS = Object.freeze({
    THEME: 'our_finances_theme',
    LAST_PROFILE: 'our_finances_last_profile',
    LAST_INDIVIDUAL: 'our_finances_last_individual',
    SESSION_YEAR: 'our_finances_session_year',
    SESSION_MONTH: 'our_finances_session_month',
    SESSION_MANILA_MONTH: 'our_finances_session_manila_month',
    SUPABASE_URL: 'our_finances_supabase_url',
    SUPABASE_KEY: 'our_finances_supabase_key',
    DELETED_EXPENSES: 'our_finances_deleted_expenses',
    LAST_SYNC_AT: 'our_finances_last_sync_at'
  });

  function getManilaDateParts(date = new Date()) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    const parts = formatter.formatToParts(date);
    const map = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = part.value;
      }
    }
    const year = Number(map.year);
    const month = Number(map.month);
    const day = Number(map.day);
    return {
      year,
      month,
      day,
      isoDate: `${map.year}-${map.month}-${map.day}`
    };
  }

  function getPeriodKey(userId, year, month) {
    return `${userId}:${year}-${String(month).padStart(2, '0')}`;
  }

  function normalizeCategoryName(name) {
    return String(name || '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
  }

  function generateId(prefix = 'rec') {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID()}`;
    }
    const rand = Math.random().toString(36).slice(2, 10);
    return `${prefix}_${Date.now().toString(36)}_${rand}`;
  }

  return {
    APP_NAME,
    COUPLE_DASHBOARD_NAME,
    DB_NAME,
    DB_VERSION,
    BACKUP_FORMAT,
    BACKUP_SCHEMA_VERSION,
    TIMEZONE,
    MIN_YEAR,
    MAX_YEAR,
    DEFAULT_BASE_YEAR,
    MAX_SAFE_CENTAVOS,
    MONTH_NAMES,
    MONTH_SHORT,
    DEFAULT_USERS,
    ALI_DEFAULT_CATEGORIES,
    CENTEIN_STARTER_CATEGORIES,
    CHART_PALETTE,
    SUPABASE_CONFIG,
    STORAGE_KEYS,
    getManilaDateParts,
    getPeriodKey,
    normalizeCategoryName,
    generateId
  };
});
