// Offline queue/cache + backup/restore helpers.
// Everything here is local to the user's own device. Queued expenses
// carry a client-generated UUID that becomes the row id in Supabase,
// so retrying a sync after a lost response cannot create duplicates
// (the second insert hits the primary key and is treated as synced).

export const queueKey = (userId) => `expense-buddy-queue-${userId}`;
export const cacheKey = (userId) => `expense-buddy-cache-${userId}`;

function readJson(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full/blocked: app still works online */ }
}

export function readQueue(userId) {
  const q = readJson(queueKey(userId), []);
  return Array.isArray(q) ? q.filter((x) => x && x.id && x.user_id === userId) : [];
}
export function writeQueue(userId, queue) {
  writeJson(queueKey(userId), queue);
}
export function readCache(userId) {
  const c = readJson(cacheKey(userId), null);
  return c && Array.isArray(c.expenses) ? c : null;
}
export function writeCache(userId, data) {
  writeJson(cacheKey(userId), data);
}
export function clearUserLocal(userId) {
  try {
    window.localStorage.removeItem(queueKey(userId));
    window.localStorage.removeItem(cacheKey(userId));
  } catch { /* ignore */ }
}

export function isNetworkError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return !navigator.onLine
    || msg.includes('failed to fetch')
    || msg.includes('network')
    || msg.includes('load failed')
    || err?.name === 'TypeError';
}

// ---- Backup download ----

export function downloadTextFile(filename, text, type = 'application/json') {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildBackup({ expenses, dailyLimit, goal, currency, language }) {
  return {
    app: 'daily-expense-buddy',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: {
      dailyLimit: Number(dailyLimit) || 300,
      goal: {
        name: goal?.name || '',
        amount: Number(goal?.amount) || 0,
        saved: Number(goal?.saved) || 0,
      },
    },
    preferences: { currency, language },
    // Only the user's own expense fields — no ids, no user_id.
    expenses: expenses.map((x) => ({
      amount: Number(x.amount),
      category: x.category,
      note: x.note || '',
      expense_date: x.expense_date,
    })),
  };
}

function csvCell(value) {
  let s = String(value ?? '');
  // CSV formula injection guard: a note/category starting with =, +, -,
  // @, tab or carriage return could run as a formula when the export is
  // opened in a spreadsheet. Prefixing with an apostrophe keeps it text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
export function expensesToCsv(expenses) {
  const rows = [['date', 'category', 'note', 'amount']];
  for (const x of expenses) rows.push([x.expense_date, x.category, x.note || '', Number(x.amount)]);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

// ---- Restore: strict validation of an untrusted file ----

export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
export const MAX_RESTORE_EXPENSES = 10000;

function validDateString(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function cleanAmount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 9999999999.99) return null;
  return Math.round(n * 100) / 100;
}

// Throws Error('invalid') / Error('tooBig'). Returns sanitized data with
// ids/user_id stripped — restored rows are always inserted as the
// currently signed-in user.
export function parseBackup(text) {
  if (text.length > MAX_BACKUP_BYTES) throw new Error('tooBig');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('invalid');
  }
  if (!data || typeof data !== 'object' || !Array.isArray(data.expenses)) {
    throw new Error('invalid');
  }
  if (data.app && data.app !== 'daily-expense-buddy') throw new Error('invalid');
  if (data.expenses.length > MAX_RESTORE_EXPENSES) throw new Error('tooBig');

  const expenses = [];
  for (const raw of data.expenses) {
    if (!raw || typeof raw !== 'object') throw new Error('invalid');
    const amount = cleanAmount(raw.amount);
    const category = String(raw.category || '').trim().replace(/\s+/g, ' ');
    const date = String(raw.expense_date || raw.date || '');
    if (amount === null) throw new Error('invalid');
    if (category.length < 1 || category.length > 30) throw new Error('invalid');
    if (!validDateString(date)) throw new Error('invalid');
    expenses.push({
      amount,
      category,
      note: String(raw.note || '').slice(0, 120),
      expense_date: date,
    });
  }

  const rawSettings = data.settings && typeof data.settings === 'object' ? data.settings : {};
  const dailyLimit = cleanAmount(rawSettings.dailyLimit ?? rawSettings.daily_limit);
  const rawGoal = rawSettings.goal && typeof rawSettings.goal === 'object' ? rawSettings.goal : {};
  const goalAmount = Number(rawGoal.amount);
  const goalSaved = Number(rawGoal.saved);
  const settings = {
    dailyLimit,
    goal: {
      name: String(rawGoal.name || '').slice(0, 60),
      amount: Number.isFinite(goalAmount) && goalAmount >= 0 && goalAmount <= 9999999999.99 ? Math.round(goalAmount * 100) / 100 : 0,
      saved: Number.isFinite(goalSaved) && goalSaved >= 0 && goalSaved <= 9999999999.99 ? Math.round(goalSaved * 100) / 100 : 0,
    },
  };
  const prefs = data.preferences && typeof data.preferences === 'object' ? data.preferences : {};
  const dates = expenses.map((x) => x.expense_date).sort();
  return {
    expenses,
    settings,
    preferences: {
      currency: typeof prefs.currency === 'string' ? prefs.currency : null,
      language: typeof prefs.language === 'string' ? prefs.language : null,
    },
    from: dates[0] || '',
    to: dates[dates.length - 1] || '',
  };
}

export function expenseSignature(x) {
  return `${x.expense_date}|${Number(x.amount)}|${String(x.category).toLowerCase()}|${String(x.note || '').trim().toLowerCase()}`;
}
