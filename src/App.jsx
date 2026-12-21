import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, isSupabaseConfigured } from './supabaseClient.js';
import { LANGUAGES, LANGUAGE_CODES, LANGUAGE_STORAGE_KEY, detectLanguage, localeForLang, makeT } from './i18n.js';
import {
  readQueue, writeQueue, readCache, writeCache, clearUserLocal, cacheKey,
  isNetworkError, downloadTextFile, buildBackup, expensesToCsv,
  parseBackup, expenseSignature, MAX_BACKUP_BYTES,
} from './dataTools.js';

const DEFAULT_CATEGORIES = ['Food', 'Bus', 'Recharge', 'Fun', 'Other'];
const CATEGORY_ICONS = { Food: '🍛', Bus: '🚌', Recharge: '📱', Fun: '🎉', Other: '🧾' };

function categoryIcon(category) {
  return CATEGORY_ICONS[category] ?? '✨';
}

// Default categories translate; custom categories stay as user typed.
function categoryLabel(category, t) {
  const key = { Food: 'catFood', Bus: 'catBus', Recharge: 'catRecharge', Fun: 'catFun', Other: 'catOther' }[category];
  return key && t ? t(key) : category;
}

// Clean a typed category name: trim, collapse spaces, Title Case words.
function normalizeCategoryName(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 30)
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

// Default categories + this user's own custom categories (from their
// saved expenses), with Other always last. So a category typed once
// under Other automatically appears in the list next time.
function deriveCategories(expenses) {
  const custom = [];
  for (const x of expenses) {
    const c = String(x.category || '').trim();
    if (c && !DEFAULT_CATEGORIES.includes(c) && !custom.includes(c)) custom.push(c);
  }
  custom.sort((a, b) => a.localeCompare(b));
  return [...DEFAULT_CATEGORIES.slice(0, -1), ...custom, 'Other'];
}
const DEFAULT_LIMIT = 300;

// Local date as YYYY-MM-DD (uses the user's own timezone, not UTC).
function toLocalDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Monday of the current week, as YYYY-MM-DD.
function startOfWeekString() {
  const now = new Date();
  const day = now.getDay(); // 0 = Sunday
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
  return toLocalDateString(monday);
}


// ---- Currency by country/language ----
// Money is shown in each person's own currency, detected from the
// browser locale/region (India ₹, USA $, UAE AED, ...). The choice is
// remembered on this device only (localStorage, no database change).
// Changing currency changes the symbol/formatting only — amounts are
// never converted with exchange rates.
const CURRENCIES = [
  ['INR', '🇮🇳', 'Indian Rupee', 'IN', '₹'],
  ['USD', '🇺🇸', 'US Dollar', 'US', '$'],
  ['GBP', '🇬🇧', 'British Pound', 'GB', '£'],
  ['EUR', '🇪🇺', 'Euro', 'DE', '€'],
  ['AED', '🇦🇪', 'UAE Dirham', 'AE', 'د.إ'],
  ['SAR', '🇸🇦', 'Saudi Riyal', 'SA', 'ر.س'],
  ['QAR', '🇶🇦', 'Qatari Riyal', 'QA', 'ر.ق'],
  ['KWD', '🇰🇼', 'Kuwaiti Dinar', 'KW', 'د.ك'],
  ['SGD', '🇸🇬', 'Singapore Dollar', 'SG', 'S$'],
  ['AUD', '🇦🇺', 'Australian Dollar', 'AU', 'A$'],
  ['CAD', '🇨🇦', 'Canadian Dollar', 'CA', 'C$'],
  ['NZD', '🇳🇿', 'New Zealand Dollar', 'NZ', 'NZ$'],
  ['JPY', '🇯🇵', 'Japanese Yen', 'JP', '¥'],
  ['KRW', '🇰🇷', 'South Korean Won', 'KR', '₩'],
  ['CNY', '🇨🇳', 'Chinese Yuan', 'CN', '¥'],
  ['CHF', '🇨🇭', 'Swiss Franc', 'CH', 'CHF'],
  ['MYR', '🇲🇾', 'Malaysian Ringgit', 'MY', 'RM'],
  ['THB', '🇹🇭', 'Thai Baht', 'TH', '฿'],
  ['IDR', '🇮🇩', 'Indonesian Rupiah', 'ID', 'Rp'],
  ['PHP', '🇵🇭', 'Philippine Peso', 'PH', '₱'],
  ['BDT', '🇧🇩', 'Bangladeshi Taka', 'BD', '৳'],
  ['PKR', '🇵🇰', 'Pakistani Rupee', 'PK', 'Rs'],
  ['LKR', '🇱🇰', 'Sri Lankan Rupee', 'LK', 'Rs'],
  ['NPR', '🇳🇵', 'Nepalese Rupee', 'NP', 'Rs'],
  ['ZAR', '🇿🇦', 'South African Rand', 'ZA', 'R'],
  ['BRL', '🇧🇷', 'Brazilian Real', 'BR', 'R$'],
];
const CURRENCY_CODES = new Set(CURRENCIES.map(([code]) => code));
const REGION_CURRENCY = {
  IN: 'INR', US: 'USD', GB: 'GBP', AE: 'AED', SG: 'SGD', AU: 'AUD',
  CA: 'CAD', JP: 'JPY', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR',
  NL: 'EUR', IE: 'EUR', PT: 'EUR', AT: 'EUR', BE: 'EUR', FI: 'EUR',
  GR: 'EUR', SA: 'SAR', QA: 'QAR', KW: 'KWD', MY: 'MYR', TH: 'THB',
  ID: 'IDR', PH: 'PHP', BD: 'BDT', PK: 'PKR', LK: 'LKR', NP: 'NPR',
  CH: 'CHF', NZ: 'NZD', ZA: 'ZAR', BR: 'BRL', KR: 'KRW', CN: 'CNY',
};
const LANGUAGE_CURRENCY = {
  hi: 'INR', ta: 'INR', te: 'INR', kn: 'INR', ml: 'INR', mr: 'INR',
  gu: 'INR', pa: 'INR', or: 'INR', as: 'INR', ur: 'PKR', si: 'LKR',
  ne: 'NPR', ja: 'JPY', ko: 'KRW', zh: 'CNY', th: 'THB', id: 'IDR',
  ms: 'MYR', de: 'EUR', fr: 'EUR', es: 'EUR', it: 'EUR', nl: 'EUR',
};
const CURRENCY_STORAGE_KEY = 'expense-buddy-currency';

function detectCurrency() {
  try {
    const saved = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (saved && CURRENCY_CODES.has(saved)) return saved;
  } catch { /* private mode etc. — fall through to detection */ }
  const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of languages) {
    if (!tag) continue;
    try {
      const region = new Intl.Locale(tag).region;
      if (region && REGION_CURRENCY[region]) return REGION_CURRENCY[region];
    } catch { /* ignore bad tags */ }
  }
  for (const tag of languages) {
    const lang = String(tag || '').split('-')[0].toLowerCase();
    if (LANGUAGE_CURRENCY[lang]) return LANGUAGE_CURRENCY[lang];
  }
  return 'INR';
}

function currencySymbol(code) {
  return CURRENCIES.find(([c]) => c === code)?.[4] ?? code;
}

function currencyDigits(code) {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency: code })
      .resolvedOptions().maximumFractionDigits;
  } catch { return 2; }
}

const moneyFormatters = new Map();
function formatMoney(value, currency = 'INR', lang = 'en') {
  const n = Number(value) || 0;
  const code = CURRENCY_CODES.has(currency) ? currency : 'INR';
  const region = CURRENCIES.find(([c]) => c === code)?.[3] ?? 'IN';
  // App language + currency's home region: en-IN stays exactly as
  // before for existing Indian users; ta-IN, es-US, de-DE etc. follow
  // the person's language and nation.
  const locale = `${lang}-${region}`;
  const key = `${locale}|${code}`;
  if (!moneyFormatters.has(key)) {
    try {
      moneyFormatters.set(key, new Intl.NumberFormat(locale, {
        style: 'currency', currency: code,
        minimumFractionDigits: 0,
        maximumFractionDigits: currencyDigits(code),
      }));
    } catch {
      moneyFormatters.set(key, new Intl.NumberFormat('en-IN', {
        style: 'currency', currency: code,
        minimumFractionDigits: 0, maximumFractionDigits: 2,
      }));
    }
  }
  return moneyFormatters.get(key).format(n);
}


// Smoothly counts between money values (today/week/month totals, remaining).
// Instant when the user prefers reduced motion.
function AnimatedMoney({ value, currency = 'INR', lang = 'en' }) {
  const target = Number(value) || 0;
  const [display, setDisplay] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const from = fromRef.current;
    if (from === target) { setDisplay(target); return undefined; }
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      fromRef.current = target;
      setDisplay(target);
      return undefined;
    }
    let raf;
    const start = performance.now();
    const duration = 750;
    const tick = (now) => {
      const t = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = from + (target - from) * eased;
      fromRef.current = current;
      setDisplay(current);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);
  const shown = currencyDigits(currency) === 0 ? Math.round(display) : display;
  return <span className="animated-amount">{formatMoney(shown, currency, lang)}</span>;
}

function friendlyDayLabel(dateString, t, locale = 'en-IN') {
  const today = toLocalDateString();
  const yesterday = toLocalDateString(new Date(Date.now() - 86400000));
  if (dateString === today) return t ? t('today') : 'Today';
  if (dateString === yesterday) return t ? t('yesterday') : 'Yesterday';
  const d = new Date(`${dateString}T00:00:00`);
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' });
}

function InstallButton({ t }) {
  const [prompt, setPrompt] = useState(null);
  const [installed, setInstalled] = useState(
    () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true,
  );
  useEffect(() => {
    const onPrompt = (e) => { e.preventDefault(); setPrompt(e); };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  if (installed) return null;
  if (!prompt) {
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (!isIos) return null;
    return <p className="muted small">{t ? t('installHint') : '📲 Install: tap Share, then “Add to Home Screen”.'}</p>;
  }
  return (
    <button
      type="button"
      className="ghost"
      onClick={async () => { prompt.prompt(); await prompt.userChoice; setPrompt(null); }}
    >
      {t ? t('installApp') : '📲 Install app'}
    </button>
  );
}

// ---- User manual with animated sample video (top-left) ----
const MANUAL_STEPS = [
  { icon: '👋', title: 'Create account / Sign in', text: 'Tap “Continue with Google”, or use your email and a password. Your expenses are private — only you can see them.', demo: 'G Continue with Google  →  Sign in ✅' },
  { icon: '🌍', title: 'Your currency', text: 'Money shows in your country currency automatically — India ₹, USA $, UAE AED. To change it, use the Currency picker on the home screen.', demo: 'India ₹  •  USA $  •  UAE AED 🌍' },
  { icon: '➕', title: 'Add an expense', text: 'Tap “+ Add expense”, type the amount, pick a category like Food or Bus, then tap Save.', demo: '₹50  🍛 Food  →  Save ✅' },
  { icon: '✨', title: 'New category', text: 'Pick “Other” and type a new name like Shopping. It is added to your category list automatically.', demo: 'Other → Shopping ✨ → added to list ✅' },
  { icon: '🎯', title: 'Daily limit', text: 'Tap “Change daily limit” and set your limit, for example ₹300. The app warns you near the limit.', demo: 'Spent ₹240 of ₹300  ⚠️ almost there' },
  { icon: '📊', title: 'See your spending', text: 'Check today, this week, monthly analytics, daily report (Thursday ₹100, Friday ₹300…) and spending insights on the home screen.', demo: 'This week ₹850  •  Top: 🍛 Food' },
  { icon: '🐷', title: 'Savings goal', text: 'Set a goal name and amount, then update how much you saved. Watch the bar grow.', demo: 'New phone ₹5,000  •  Saved ₹1,200 🐷' },
  { icon: '💾', title: 'Backup & offline', text: 'In “Your data” you can download a backup file and restore it later. If internet goes, new expenses save on your phone and sync automatically when internet returns.', demo: 'No internet 📴 → saved → sync ✅' },
  { icon: '📲', title: 'Install on phone', text: 'In Safari tap Share → “Add to Home Screen”. On Android tap “Install app”.', demo: 'Share ⬆️ → Add to Home Screen 📲' },
];

function UserManual({ t }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(true);

  // Sample video: auto-play the mock walkthrough while the manual is open.
  useEffect(() => {
    if (!open || !playing) return undefined;
    const t = setInterval(() => setStep((s) => (s + 1) % MANUAL_STEPS.length), 2400);
    return () => clearInterval(t);
  }, [open, playing]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const current = MANUAL_STEPS[step];
  return (
    <>
      <style>{'@keyframes manualPop{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}@keyframes manualFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}}'}</style>
      {/* In-flow top-left bar: sits above the heading, never overlaps the app name. */}
      <div className="manual-bar">
        <button type="button" className="manual-btn" aria-label="Open user manual" onClick={() => { setOpen(true); setPlaying(true); }}>
          📖 {t('manual')}
        </button>
      </div>
      {open && (
        <div
          className="manual-overlay"
          role="dialog" aria-modal="true" aria-label="User manual"
          onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 70, background: 'rgba(43,26,18,0.62)', overflowY: 'auto', padding: '18px 12px 40px' }}
        >
          <div
            className="manual-panel"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 520, margin: '0 auto', background: '#fffaf2', borderRadius: 20, padding: 20, animation: 'manualPop .35s ease' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <h2 style={{ margin: 0 }}>📖 {t('userManual')}</h2>
              <button type="button" className="ghost" aria-label="Close manual" onClick={() => setOpen(false)}>✕ {t('close')}</button>
            </div>
            <p className="muted small">{t('manualIntro')}</p>

            {/* Sample video: animated in-app demo, works offline */}
            <div aria-label="Sample video" style={{ background: 'linear-gradient(160deg,#3b2a1e,#b7793f)', borderRadius: 16, padding: '18px 16px', color: '#fff', textAlign: 'center' }}>
              <div style={{ fontSize: '0.8rem', letterSpacing: 1, opacity: 0.85 }}>▶ {t('sampleVideo')}</div>
              <div key={step} style={{ animation: 'manualPop .45s ease', minHeight: 150, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 8 }}>
                <div style={{ fontSize: '3rem', animation: 'manualFloat 2s ease-in-out infinite' }}>{current.icon}</div>
                <div style={{ fontWeight: 800, fontSize: '1.15rem' }}>{step + 1}. {current.title}</div>
                <div style={{ background: 'rgba(255,255,255,0.16)', borderRadius: 12, padding: '10px 12px', fontWeight: 600 }}>{current.demo}</div>
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 6, margin: '10px 0' }}>
                {MANUAL_STEPS.map((s, i) => (
                  <button key={s.title} type="button" aria-label={`Video step ${i + 1}: ${s.title}`}
                    onClick={() => { setStep(i); setPlaying(false); }}
                    style={{ width: i === step ? 22 : 9, height: 9, borderRadius: 999, border: 'none', padding: 0, background: i === step ? '#fff' : 'rgba(255,255,255,0.4)', transition: 'width .3s' }} />
                ))}
              </div>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
                <button type="button" className="ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.5)' }}
                  onClick={() => { setStep((step - 1 + MANUAL_STEPS.length) % MANUAL_STEPS.length); setPlaying(false); }}>⏮ {t('prev')}</button>
                <button type="button" className="ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.5)' }}
                  onClick={() => setPlaying(!playing)}>{playing ? `⏸ ${t('pause')}` : `▶ ${t('play')}`}</button>
                <button type="button" className="ghost" style={{ color: '#fff', borderColor: 'rgba(255,255,255,0.5)' }}
                  onClick={() => { setStep((step + 1) % MANUAL_STEPS.length); setPlaying(false); }}>{t('next')} ⏭</button>
              </div>
            </div>

            <ol style={{ paddingLeft: 22, lineHeight: 1.55 }}>
              {MANUAL_STEPS.map((s, i) => (
                <li key={s.title} style={{ margin: '10px 0', fontWeight: i === step ? 700 : 400 }}>
                  {s.icon} <strong>{s.title}:</strong> {s.text}
                </li>
              ))}
            </ol>
            <p className="muted small">{t('manualTip')}</p>
            <button type="button" className="primary" onClick={() => setOpen(false)}>{t('gotIt')} ✅</button>
          </div>
        </div>
      )}
    </>
  );
}

// ---- App-opening splash: plays once per page load / PWA launch ----
// Covers the auth-loading moment, then lifts away revealing login or
// home already mounted underneath. Exit starts ~3.15s, gone by ~3.62s
// no matter what (Samvel asked for +2s); tap to skip sooner; skipped
// entirely when the user prefers reduced motion.
const SPLASH_STARS = [
  [12, 16, 0, 18], [82, 12, 0.25, 22], [24, 30, 0.5, 14], [70, 26, 0.1, 16],
  [8, 52, 0.65, 15], [90, 48, 0.4, 19], [18, 74, 1.4, 20], [78, 72, 1.75, 15],
  [34, 10, 2.05, 13], [58, 84, 1.2, 17], [44, 66, 2.35, 12], [64, 40, 1.55, 13],
  [28, 88, 2.6, 15], [86, 30, 2.2, 14],
];
const SPLASH_COINS = [
  [16, 0, 20], [30, 0.35, 15], [68, 0.15, 17], [84, 0.5, 21], [48, 0.65, 14], [58, 0.05, 12],
  [22, 1.5, 16], [76, 1.85, 18], [40, 2.15, 13], [62, 2.45, 15],
];

function OpeningSplash({ phase, onSkip, t }) {
  if (phase === 'gone') return null;
  return (
    <div
      className={`app-opening ${phase === 'exit' ? 'app-opening-exit' : ''}`}
      aria-hidden="true"
      onClick={onSkip}
    >
      <span className="app-opening-glow app-opening-glow-a" />
      <span className="app-opening-glow app-opening-glow-b" />
      <span className="app-opening-glow app-opening-glow-c" />
      {SPLASH_STARS.map(([left, top, delay, size], i) => (
        <span
          key={`star-${i}`}
          className="app-opening-star"
          style={{ left: `${left}%`, top: `${top}%`, animationDelay: `${delay}s`, fontSize: size }}
        >✦</span>
      ))}
      {SPLASH_COINS.map(([left, delay, size], i) => (
        <span
          key={`coin-${i}`}
          className="app-opening-coin"
          style={{ left: `${left}%`, animationDelay: `${delay}s`, fontSize: size }}
        >₹</span>
      ))}
      <div className="app-opening-centre">
        <div className="app-opening-logo-wrap">
          <span className="splash-ring splash-ring-outer" />
          <span className="splash-ring splash-ring-inner" />
          <div className="app-opening-logo">💸</div>
        </div>
        <div className="app-opening-name">
          <span style={{ animationDelay: '0.35s' }}>Daily</span>{' '}
          <span style={{ animationDelay: '0.48s' }}>Expense</span>{' '}
          <span style={{ animationDelay: '0.61s' }}>Buddy</span>
        </div>
        <p className="app-opening-tagline">{t ? t('tagline') : 'Track small. Save big. 🎀'}</p>
        <div className="app-opening-progress"><span /></div>
        <p className="app-opening-skip">{t ? t('tapSkip') : 'Tap to skip'}</p>
      </div>
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState(detectLanguage);
  const t = makeT(lang);
  useEffect(() => {
    try { window.localStorage.setItem(LANGUAGE_STORAGE_KEY, lang); } catch { /* ignore */ }
    document.documentElement.lang = localeForLang(lang);
  }, [lang]);
  const [splashPhase, setSplashPhase] = useState(() => (
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'gone' : 'show'
  ));

  const splashTimers = useRef([]);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined;
    splashTimers.current = [
      setTimeout(() => setSplashPhase('exit'), 3150),
      setTimeout(() => setSplashPhase('gone'), 3620),
    ];
    return () => splashTimers.current.forEach(clearTimeout);
  }, []);
  const skipSplash = () => {
    splashTimers.current.forEach(clearTimeout);
    setSplashPhase((phase) => (phase === 'show' ? 'exit' : phase));
    splashTimers.current = [setTimeout(() => setSplashPhase('gone'), 470)];
  };

  if (!isSupabaseConfigured) {
    return (
      <>
        <SetupScreen />
        <OpeningSplash phase={splashPhase} onSkip={skipSplash} t={t} />
      </>
    );
  }
  return (
    <>
      <UserManual t={t} />
      <ExpenseBuddy lang={lang} setLang={setLang} t={t} />
      <OpeningSplash phase={splashPhase} onSkip={skipSplash} t={t} />
    </>
  );
}

function SetupScreen() {
  return (
    <main className="shell">
      <section className="card setup">
        <h1>💸 Daily Expense Buddy</h1>
        <p>Almost there — this app needs its database connection before anyone can sign in.</p>
        <p>Nothing is being saved right now, and there is no demo data. To finish setup:</p>
        <ol>
          <li>Create a free Supabase project.</li>
          <li>Run <code>supabase/schema.sql</code> in the Supabase SQL Editor.</li>
          <li>
            Copy <code>.env.example</code> to <code>.env</code> and fill in{' '}
            <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>{' '}
            (Supabase → Project Settings → API).
          </li>
          <li>Restart the app locally, or redeploy it on Vercel after adding the same two environment variables there.</li>
        </ol>
        <p className="muted">Full beginner-friendly steps are in README.md.</p>
      </section>
    </main>
  );
}

// After Google/email-link login, Supabase returns to this page with a
// one-time ?code=... (PKCE) or tokens in the URL. Once the session is
// established, remove those parameters so they don't linger in the
// address bar, browser history, or a copied/shared link.
function cleanAuthParamsFromUrl() {
  try {
    const url = new URL(window.location.href);
    const authParams = ['code', 'access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type', 'type', 'error', 'error_code', 'error_description'];
    let changed = false;
    for (const key of authParams) {
      if (url.searchParams.has(key)) { url.searchParams.delete(key); changed = true; }
    }
    if (url.hash && /access_token|refresh_token|error/.test(url.hash)) {
      url.hash = '';
      changed = true;
    }
    if (changed) window.history.replaceState({}, '', url.pathname + url.search + url.hash);
  } catch {
    // Non-fatal: the session still works even if the URL cannot be cleaned.
  }
}

// Turn Supabase auth errors into safe, friendly messages. Raw errors can
// reveal whether an email is already registered (user enumeration), so
// they are never shown to the user directly.
function safeAuthError(err, mode, t) {
  const raw = String(err?.message || '').toLowerCase();
  const code = String(err?.code || '').toLowerCase();
  if (raw.includes('invalid login credentials') || code === 'invalid_credentials') {
    return t('errWrong');
  }
  if (raw.includes('email not confirmed') || code === 'email_not_confirmed') {
    return t('errConfirm');
  }
  if (raw.includes('already registered') || raw.includes('already exists') || code === 'user_already_exists') {
    return t('errExists');
  }
  if (raw.includes('password') && (raw.includes('weak') || raw.includes('short') || raw.includes('least'))) {
    return t('weakPassword');
  }
  if (raw.includes('rate limit') || raw.includes('too many') || err?.status === 429) {
    return t('errRate');
  }
  if (raw.includes('fetch') || raw.includes('network')) {
    return t('errNetwork');
  }
  if (raw.includes('invalid email') || raw.includes('unable to validate email')) {
    return t('errEmail');
  }
  return mode === 'signup' ? t('errSignup') : t('errSignin');
}

// Animated connection banner: pulsing wifi-off while offline, then a
// twinkling "back online" success state that auto-hides.
function ConnectionBanner({ online, justReconnected, queuedCount = 0, syncing = false, t }) {
  if (!online) {
    return (
      <div className="connection-banner offline" role="status" aria-live="polite">
        <span className="connection-icon" aria-hidden="true">📴</span>
        <span>
          <strong>{t('offlineTitle')}</strong> — {t('offlineMsg')}
          {queuedCount > 0 ? <> {t('offlineQueued', { n: queuedCount })}</> : null}
        </span>
        <span className="connection-pulse" aria-hidden="true" />
      </div>
    );
  }
  if (justReconnected || syncing) {
    return (
      <div className="connection-banner online" role="status" aria-live="polite">
        <span className="connection-icon online-icon" aria-hidden="true">✅</span>
        <span>
          <strong>{t('backOnline')}</strong> — {syncing ? t('syncing') : t('backOnlineMsg')}
          <span className="connection-twinkle" aria-hidden="true"> ✦ ✦</span>
        </span>
      </div>
    );
  }
  return null;
}

function ExpenseBuddy({ lang, setLang, t }) {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [justReconnected, setJustReconnected] = useState(false);
  const [reconnectTick, setReconnectTick] = useState(0);
  const [goodbyeKey, setGoodbyeKey] = useState('');

  useEffect(() => {
    let timer;
    const goOffline = () => { setOnline(false); setJustReconnected(false); };
    const goOnline = () => {
      setOnline(true);
      setJustReconnected(true);
      setReconnectTick((n) => n + 1);
      clearTimeout(timer);
      timer = setTimeout(() => setJustReconnected(false), 4000);
    };
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    return () => {
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
      setAuthLoading(false);
      cleanAuthParamsFromUrl();
    });
    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      setAuthLoading(false);
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') cleanAuthParamsFromUrl();
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  if (authLoading) {
    return (
      <main className="shell">
        <p className="center muted loading-pulse"><span className="spinner" aria-hidden="true" /> {t('loading')}</p>
      </main>
    );
  }

  if (!user) {
    return (
      <>
        <ConnectionBanner online={online} justReconnected={justReconnected} t={t} />
        <AuthScreen lang={lang} setLang={setLang} t={t} goodbyeKey={goodbyeKey} />
      </>
    );
  }
  return (
    <HomeScreen
      user={user} lang={lang} setLang={setLang} t={t}
      online={online} justReconnected={justReconnected} reconnectTick={reconnectTick}
      onAccountDeleted={(key) => { setGoodbyeKey(key); setUser(null); }}
    />
  );
}

function AuthScreen({ lang, setLang, t, goodbyeKey = '' }) {
  const [mode, setMode] = useState('signin'); // 'signin' | 'signup'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  // Which way the form slides when switching Sign in <-> Create account.
  const [slideDir, setSlideDir] = useState('none');
  const [showPassword, setShowPassword] = useState(false);
  // Gentle client-side cooldown after repeated failed sign-ins.
  // (Real rate limiting is enforced server-side by Supabase; this only
  // slows down guessing in this browser and gives clear feedback.)
  const [failedAttempts, setFailedAttempts] = useState(() => {
    try { return Number(sessionStorage.getItem('auth-failed-attempts')) || 0; } catch { return 0; }
  });
  const [cooldownUntil, setCooldownUntil] = useState(() => {
    try { return Number(sessionStorage.getItem('auth-cooldown-until')) || 0; } catch { return 0; }
  });
  const [nowTick, setNowTick] = useState(Date.now());
  const cooldownSeconds = Math.max(0, Math.ceil((cooldownUntil - nowTick) / 1000));

  useEffect(() => {
    if (cooldownSeconds <= 0) return undefined;
    const timer = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(timer);
  }, [cooldownSeconds > 0]);

  function registerFailedAttempt() {
    const attempts = failedAttempts + 1;
    setFailedAttempts(attempts);
    try { sessionStorage.setItem('auth-failed-attempts', String(attempts)); } catch { /* ignore */ }
    if (attempts >= 3) {
      const waitSeconds = Math.min(60, 15 * 2 ** (attempts - 3));
      const until = Date.now() + waitSeconds * 1000;
      setCooldownUntil(until);
      setNowTick(Date.now());
      try { sessionStorage.setItem('auth-cooldown-until', String(until)); } catch { /* ignore */ }
    }
  }

  function clearFailedAttempts() {
    setFailedAttempts(0);
    setCooldownUntil(0);
    try {
      sessionStorage.removeItem('auth-failed-attempts');
      sessionStorage.removeItem('auth-cooldown-until');
    } catch { /* ignore */ }
  }

  function switchMode(next) {
    if (next === mode) return;
    setSlideDir(next === 'signup' ? 'right' : 'left');
    setMode(next);
  }

  async function handleGoogle() {
    setGoogleBusy(true);
    setMessage('');
    setError('');
    try {
      const { error: googleError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin },
      });
      if (googleError) throw googleError;
      // Browser redirects to Google, then back here signed in.
    } catch (err) {
      setError(t('googleNotReady'));
      setGoogleBusy(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (cooldownSeconds > 0) {
      setError(t('tooManyTries', { s: cooldownSeconds }));
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (mode === 'signup') {
      // Stronger passwords for NEW accounts only; existing users with
      // older shorter passwords can still sign in as before.
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
        setError(t('weakPassword'));
        return;
      }
    }
    setBusy(true);
    setMessage('');
    setError('');
    try {
      if (mode === 'signup') {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (signUpError) throw signUpError;
        clearFailedAttempts();
        if (!data.session) {
          // Email confirmation is turned on in Supabase. Wording stays
          // neutral so it never confirms whether the email was new.
          setMessage(t('confirmEmailMsg'));
          switchMode('signin');
        }
        // If a session came back, onAuthStateChange takes us to Home.
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) throw signInError;
        clearFailedAttempts();
      }
      setPassword('');
    } catch (err) {
      if (mode === 'signin') registerFailedAttempt();
      setError(safeAuthError(err, mode, t));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={`shell auth-shell auth-mode-${mode}`}>
      {/* Hero: deep navy-purple with flowing colour waves, like a premium
          finance app. The white sheet below rises over it on load. */}
      <section className="auth-hero">
        <AuthWaves />
        <div className="auth-brand">
          <span className="auth-brand-logo" aria-hidden="true">💸</span>
          <span className="auth-brand-name">Daily Expense Buddy</span>
        </div>
        <div key={mode} className={`auth-hero-text auth-hero-text-${slideDir}`}>
          <h1>{mode === 'signup' ? t('startTracking') : t('welcomeBack')}</h1>
          <p>
            {mode === 'signup' ? t('heroSignup') : t('heroSignin')}
          </p>
        </div>
      </section>

      <section className="auth-sheet auth">
        {goodbyeKey && <p className="notice success alert-slide" role="status">{t(goodbyeKey)}</p>}
        <div className="auth-lang-row">
          <label htmlFor="auth-language-select">🌐 {t('language')}</label>
          <select
            id="auth-language-select"
            className="currency-select"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
            aria-label={t('chooseLanguage')}
          >
            {LANGUAGES.map(([code, name]) => (
              <option key={code} value={code}>{name}</option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="google-btn"
          onClick={handleGoogle}
          disabled={googleBusy || busy}
          aria-busy={googleBusy}
        >
          {googleBusy ? (
            <span className="spinner" aria-hidden="true" />
          ) : (
            <svg className="google-g" viewBox="0 0 48 48" aria-hidden="true">
              <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z" />
              <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
              <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
              <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z" />
            </svg>
          )}
          <span>{googleBusy ? t('openingGoogle') : t('continueGoogle')}</span>
        </button>
        <div className="auth-divider" aria-hidden="true"><span>{t('orEmail')}</span></div>

        <div className={`tabs tabs-${mode}`} role="tablist">
          <span className="tab-pill" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            className={mode === 'signin' ? 'tab active' : 'tab'}
            onClick={() => switchMode('signin')}
          >
            {t('signIn')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'tab active' : 'tab'}
            onClick={() => switchMode('signup')}
          >
            {t('createAccount')}
          </button>
        </div>

        <form key={mode} className={`auth-form form-slide-${slideDir}`} onSubmit={handleSubmit}>
          <label>
            <span className="auth-field-label"><span aria-hidden="true">✉️</span> {t('email')}</span>
            <input
              type="email"
              name="email"
              required
              autoComplete="email"
              autoCapitalize="none"
              spellCheck="false"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
            />
          </label>
          <label>
            <span className="auth-field-label"><span aria-hidden="true">🔒</span> {t('password')}</span>
            <span className="password-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                name="password"
                required
                minLength={mode === 'signup' ? 8 : undefined}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? t('passwordPlaceholder') : t('yourPassword')}
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? t('hidePassword') : t('showPassword')}
                aria-pressed={showPassword}
              >
                {showPassword ? t('hide') : t('show')}
              </button>
            </span>
            {mode === 'signup' && (
              <span className="password-hint">{t('passwordHint')}</span>
            )}
          </label>
          {cooldownSeconds > 0 && (
            <p className="notice error notice-enter" role="alert">
              {t('tooManyTries', { s: cooldownSeconds })}
            </p>
          )}
          {message && <p className="notice success notice-enter" role="status">{message}</p>}
          {error && <p className="notice error notice-enter" role="alert">{error}</p>}
          <button type="submit" className={busy ? 'primary auth-submit busy' : 'primary auth-submit'} disabled={busy || cooldownSeconds > 0} aria-busy={busy}>
            {busy && <span className="spinner spinner-light" aria-hidden="true" />}
            <span>{busy ? t('pleaseWait') : cooldownSeconds > 0 ? t('waitSeconds', { s: cooldownSeconds }) : mode === 'signup' ? t('createMyAccount') : t('signIn')}</span>
          </button>
        </form>

        <div className="auth-install">
          <InstallButton t={t} />
        </div>
      </section>
    </main>
  );
}

// Layered flowing waves for the auth hero. Each ribbon sweeps in on load
// (wrapper) then drifts slowly forever (inner SVG) — transform only,
// so it stays smooth on mobile Safari.
function AuthWaves() {
  const ribbons = [
    'M-20,6 C70,86 210,18 420,84 L420,132 C230,66 84,138 -20,58 Z',
    'M-20,34 C80,112 220,46 420,110 L420,156 C240,92 92,164 -20,86 Z',
    'M-20,62 C90,138 230,74 420,136 L420,180 C250,118 100,190 -20,114 Z',
    'M-20,90 C100,162 240,102 420,162 L420,204 C260,144 108,214 -20,142 Z',
  ];
  return (
    <div className="auth-waves" aria-hidden="true">
      {ribbons.map((d, i) => (
        <div key={d} className={`auth-wave auth-wave-${i + 1}`}>
          <svg viewBox="0 0 400 220" preserveAspectRatio="none" focusable="false">
            <path d={d} />
          </svg>
        </div>
      ))}
    </div>
  );
}

function HomeScreen({ user, lang, setLang, t, online = true, justReconnected = false, reconnectTick = 0, onAccountDeleted }) {
  // Start from this device's cached copy so the app still shows data
  // when it opens with no internet; fresh data replaces it on load.
  const [cached] = useState(() => readCache(user.id));
  const [expenses, setExpenses] = useState(() => cached?.expenses ?? []);
  const [dailyLimit, setDailyLimit] = useState(() => Number(cached?.dailyLimit) || DEFAULT_LIMIT);
  const [loading, setLoading] = useState(!cached);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [queued, setQueued] = useState(() => readQueue(user.id));
  const [syncing, setSyncing] = useState(false);
  const syncingRef = useRef(false);
  const [editing, setEditing] = useState(null); // expense object or 'new' or null
  const [editingLimit, setEditingLimit] = useState(false);
  const [goal, setGoal] = useState(() => cached?.goal ?? { name: '', amount: 0, saved: 0 });
  const [editingGoal, setEditingGoal] = useState(false);
  const [expandedDay, setExpandedDay] = useState(null);
  const [reportOpen, setReportOpen] = useState(true);
  const [freshIds, setFreshIds] = useState(() => new Set());
  const [currency, setCurrency] = useState(detectCurrency);
  const fmt = (value) => formatMoney(value, currency, lang);
  const locale = localeForLang(lang);
  useEffect(() => {
    try { window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency); } catch { /* ignore */ }
  }, [currency]);
  const seenExpensesRef = useRef(null);

  // Server expenses + offline-queued expenses (deduped by id, so a
  // queued item disappears from the queue view once it has synced).
  const allExpenses = useMemo(() => {
    const serverIds = new Set(expenses.map((x) => x.id));
    const pending = queued.filter((q) => !serverIds.has(q.id)).map((q) => ({ ...q, queued: true }));
    return [...pending, ...expenses].sort((a, b) => (
      a.expense_date === b.expense_date ? 0 : a.expense_date < b.expense_date ? 1 : -1
    ));
  }, [expenses, queued]);

  function updateQueue(next) {
    setQueued(next);
    writeQueue(user.id, next);
  }

  // Highlight an expense that was just added or edited (not on first load).
  useEffect(() => {
    if (loading) return;
    const snapshot = new Map(expenses.map((x) => [x.id, `${x.amount}|${x.category}|${x.note || ''}|${x.expense_date}`]));
    if (seenExpensesRef.current === null) {
      seenExpensesRef.current = snapshot;
      return;
    }
    const fresh = new Set();
    for (const [id, sig] of snapshot) {
      if (seenExpensesRef.current.get(id) !== sig) fresh.add(id);
    }
    seenExpensesRef.current = snapshot;
    if (fresh.size === 0) return undefined;
    setFreshIds(fresh);
    const t = setTimeout(() => setFreshIds(new Set()), 2600);
    return () => clearTimeout(t);
  }, [expenses, loading]);

  async function loadData({ silent = false } = {}) {
    if (!silent) setLoading(true);
    setError('');
    // Every query is scoped to the signed-in user. Row Level Security
    // in the database enforces the same rule on the server side.
    let expensesResult;
    let settingsResult;
    try {
      [expensesResult, settingsResult] = await Promise.all([
        supabase
          .from('expenses')
          .select('*')
          .eq('user_id', user.id)
          .order('expense_date', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('user_settings')
          .select('*')
          .eq('user_id', user.id)
          .maybeSingle(),
      ]);
    } catch (err) {
      // Offline / network failure: keep showing cached data, the
      // connection banner explains what is happening.
      if (!isNetworkError(err)) setError(t('errNetwork'));
      setLoading(false);
      return;
    }

    if (expensesResult.error) {
      if (!isNetworkError(expensesResult.error)) {
        setError(`Could not load expenses: ${expensesResult.error.message}`);
      }
      setLoading(false);
      return;
    }
    const freshExpenses = expensesResult.data ?? [];
    setExpenses(freshExpenses);
    let freshLimit = dailyLimit;
    let freshGoal = goal;
    if (settingsResult.data) {
      freshLimit = Number(settingsResult.data.daily_limit) || DEFAULT_LIMIT;
      freshGoal = { name: settingsResult.data.goal_name || '', amount: Number(settingsResult.data.goal_amount) || 0, saved: Number(settingsResult.data.goal_saved) || 0 };
      setDailyLimit(freshLimit);
      setGoal(freshGoal);
    }
    writeCache(user.id, { expenses: freshExpenses, dailyLimit: freshLimit, goal: freshGoal });
    setLoading(false);
  }

  // Push offline-queued expenses to Supabase. Each carries a
  // client-generated UUID as its row id, so if a response was lost
  // after a successful insert, the retry hits the primary key
  // (23505) and is treated as already synced — never a duplicate.
  async function syncQueue() {
    if (syncingRef.current || !navigator.onLine) return;
    const pending = readQueue(user.id);
    if (pending.length === 0) return;
    syncingRef.current = true;
    setSyncing(true);
    let remaining = [...pending];
    for (const item of pending) {
      const { error: insertError } = await supabase.from('expenses').insert({
        id: item.id,
        user_id: user.id,
        amount: item.amount,
        category: item.category,
        note: item.note || '',
        expense_date: item.expense_date,
      });
      if (!insertError || insertError.code === '23505') {
        remaining = remaining.filter((q) => q.id !== item.id);
        updateQueue(remaining);
      } else if (isNetworkError(insertError)) {
        break; // still offline: keep the rest queued
      } else {
        break; // unexpected error: keep queued, do not lose data
      }
    }
    syncingRef.current = false;
    setSyncing(false);
    if (remaining.length < pending.length) await loadData({ silent: true });
  }

  useEffect(() => {
    loadData();
    syncQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user.id]);

  // Recovery: when internet returns, sync the offline queue first,
  // then refresh everything from Supabase.
  useEffect(() => {
    if (reconnectTick === 0) return;
    (async () => {
      await syncQueue();
      await loadData({ silent: true });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reconnectTick]);

  const today = toLocalDateString();
  const weekStart = startOfWeekString();

  const todayTotal = useMemo(
    () =>
      allExpenses
        .filter((x) => x.expense_date === today)
        .reduce((sum, x) => sum + Number(x.amount), 0),
    [allExpenses, today],
  );

  const weekExpenses = useMemo(
    () => allExpenses.filter((x) => x.expense_date >= weekStart && x.expense_date <= today),
    [allExpenses, weekStart, today],
  );
  const weekTotal = weekExpenses.reduce((sum, x) => sum + Number(x.amount), 0);

  const categories = useMemo(() => deriveCategories(allExpenses), [allExpenses]);

  const categoryTotals = useMemo(() => {
    const totals = Object.fromEntries(categories.map((c) => [c, 0]));
    for (const x of weekExpenses) {
      totals[x.category] = (totals[x.category] || 0) + Number(x.amount);
    }
    return totals;
  }, [weekExpenses, categories]);
  const maxCategory = Math.max(...Object.values(categoryTotals), 1);

  const monthPrefix = today.slice(0, 7);
  const lastMonthDate = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1);
  const lastMonthPrefix = toLocalDateString(lastMonthDate).slice(0, 7);
  const monthExpenses = allExpenses.filter((x) => String(x.expense_date||'').startsWith(monthPrefix));
  const monthTotal = monthExpenses.reduce((sum, x) => sum + Number(x.amount), 0);
  const lastMonthTotal = allExpenses.filter((x) => String(x.expense_date||'').startsWith(lastMonthPrefix)).reduce((sum, x) => sum + Number(x.amount), 0);
  const monthCategoryTotals = Object.fromEntries(categories.map((c) => [c, 0]));
  for (const x of monthExpenses) monthCategoryTotals[x.category] = (monthCategoryTotals[x.category] || 0) + Number(x.amount);
  const maxMonthCategory = Math.max(...Object.values(monthCategoryTotals), 1);
  const topCategory = categories.reduce((a, b) => ((monthCategoryTotals[b] || 0) > (monthCategoryTotals[a] || 0) ? b : a), categories[0]);
  const dayOfMonth = Number(today.slice(8, 10));
  const avgPerDay = dayOfMonth ? monthTotal / dayOfMonth : 0;
  const monthName = new Date().toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const monthChange = lastMonthTotal > 0 ? ((monthTotal - lastMonthTotal) / lastMonthTotal) * 100 : null;

  const insights = [];
  if (monthTotal > 0) {
    insights.push(t('insightBiggest', { cat: `${categoryIcon(topCategory)} ${categoryLabel(topCategory, t)}`, pct: Math.round((monthCategoryTotals[topCategory] / monthTotal) * 100) }));
    const biggest = [...monthExpenses].sort((a, b) => Number(b.amount) - Number(a.amount))[0];
    if (biggest) insights.push(t('insightBiggestSingle', { amount: fmt(biggest.amount), cat: categoryLabel(biggest.category, t) }) + (biggest.note ? ` (${biggest.note})` : ''));
    const daysInMonth = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).getDate();
    insights.push(t('insightProjection', { amount: fmt(avgPerDay * daysInMonth) }));
    if (avgPerDay < dailyLimit) insights.push(t('insightSaving', { amount: fmt((dailyLimit - avgPerDay) * daysInMonth) }));
    else insights.push(t('insightAbove', { cat: categoryLabel(topCategory, t) }));
  }

  const grouped = useMemo(() => {
    const groups = new Map();
    for (const x of allExpenses) {
      if (!groups.has(x.expense_date)) groups.set(x.expense_date, []);
      groups.get(x.expense_date).push(x);
    }
    return [...groups.entries()];
  }, [allExpenses]);

  // Daily report: last 7 days, today first. Tap a day to see its expenses.
  const dailyReports = useMemo(() => {
    const byDate = new Map(grouped);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() - i);
      const date = toLocalDateString(d);
      const items = byDate.get(date) || [];
      const total = items.reduce((sum, x) => sum + Number(x.amount), 0);
      return {
        date, items, total,
        weekday: d.toLocaleDateString(locale, { weekday: 'long' }),
        dateLabel: d.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
      };
    });
  }, [grouped, locale]);
  const maxDayTotal = Math.max(...dailyReports.map((r) => r.total), 1);

  const remaining = dailyLimit - todayTotal;
  const overLimit = remaining < 0;
  const progress = Math.min((todayTotal / dailyLimit) * 100, 100);

  async function handleDelete(expense) {
    if (!online) { setError(t('offlineRetry')); return; }
    const ok = window.confirm(
      t('deleteConfirm', { amount: fmt(expense.amount), cat: categoryLabel(expense.category, t) }),
    );
    if (!ok) return;
    const { error: deleteError } = await supabase
      .from('expenses')
      .delete()
      .eq('id', expense.id)
      .eq('user_id', user.id);
    if (deleteError) {
      setError(`Could not delete: ${deleteError.message}`);
      return;
    }
    setEditing(null);
    loadData();
  }

  async function handleSaveGoal(newGoal) {
    if (!online) { setError(t('offlineRetry')); return; }
    const { error: saveError } = await supabase.from('user_settings').upsert({ user_id: user.id, daily_limit: dailyLimit, goal_name: newGoal.name, goal_amount: newGoal.amount, goal_saved: newGoal.saved }, { onConflict: 'user_id' });
    if (saveError) { setError(`Could not save goal: ${saveError.message}`); return; }
    setGoal(newGoal); setEditingGoal(false);
  }

  async function handleSaveLimit(newLimit) {
    if (!online) { setError(t('offlineRetry')); return; }
    const { error: saveError } = await supabase
      .from('user_settings')
      .upsert({ user_id: user.id, daily_limit: newLimit }, { onConflict: 'user_id' })
      .eq('user_id', user.id);
    if (saveError) {
      setError(`Could not save limit: ${saveError.message}`);
      return;
    }
    setDailyLimit(newLimit);
    setEditingLimit(false);
  }

  return (
    <main className="shell home-enter">
      <header key="topbar" className="topbar home-rise" style={{ animationDelay: '0s' }}>
        <h1>💸 Daily Expense Buddy</h1>
        <button type="button" className="ghost" onClick={() => {
          // Clear cached data on sign-out (shared-device privacy);
          // the offline queue stays so unsynced expenses are not lost.
          try { window.localStorage.removeItem(cacheKey(user.id)); } catch { /* ignore */ }
          supabase.auth.signOut({ scope: 'global' });
        }}>
          {t('signOut')}
        </button>
      </header>
      <p key="signedin" className="muted small home-rise" style={{ animationDelay: '0.05s' }}>{t('signedInAs', { email: user.email })}</p>
      <div key="currency" className="currency-row home-rise" style={{ animationDelay: '0.08s' }}>
        <label htmlFor="language-select">🌐 {t('language')}</label>
        <select
          id="language-select"
          className="currency-select"
          value={lang}
          onChange={(e) => setLang(e.target.value)}
          aria-label={t('chooseLanguage')}
        >
          {LANGUAGES.map(([code, name]) => (
            <option key={code} value={code}>{name}</option>
          ))}
        </select>
        <label htmlFor="currency-select">🌍 {t('currency')}</label>
        <select
          id="currency-select"
          className="currency-select"
          value={currency}
          onChange={(e) => setCurrency(e.target.value)}
          aria-label={t('chooseCurrency')}
        >
          {CURRENCIES.map(([code, flag, name, , symbol]) => (
            <option key={code} value={code}>{flag} {code} · {name} ({symbol})</option>
          ))}
        </select>
        <span className="muted small">{t('autoCountry')}</span>
      </div>
      <InstallButton key="install" t={t} />

      <ConnectionBanner
        online={online} justReconnected={justReconnected}
        queuedCount={queued.length} syncing={syncing} t={t}
      />
      {notice && <p key="notice" className="notice success alert-slide" role="status">{notice}</p>}
      {error && <p key="error" className="notice error alert-slide">{error}</p>}
      {todayTotal >= dailyLimit ? (
        <p key="budget-alert" className="notice error alert-slide">{t('budgetCrossed', { limit: fmt(dailyLimit) })}</p>
      ) : todayTotal >= dailyLimit * 0.8 ? (
        <p key="budget-alert" className="notice alert-slide">{t('budgetCareful', { pct: Math.round((todayTotal / dailyLimit) * 100), left: fmt(dailyLimit - todayTotal) })}</p>
      ) : null}
      {monthTotal >= dailyLimit * 30 ? (
        <p key="monthly-alert" className="notice error alert-slide">{t('monthlyCrossed', { amount: fmt(dailyLimit * 30) })}</p>
      ) : monthTotal >= dailyLimit * 30 * 0.8 ? (
        <p key="monthly-alert" className="notice alert-slide">{t('monthlyPct', { pct: Math.round((monthTotal / (dailyLimit * 30)) * 100) })}</p>
      ) : null}

      <div className="home-grid">
      <section key="hero" className="card hero home-rise spent-today-always spent-today-max">
        <span className="spent-today-flow" aria-hidden="true" />
        <span className="spent-today-wave spent-today-wave-a" aria-hidden="true" />
        <span className="spent-today-wave spent-today-wave-b" aria-hidden="true" />
        <span className="spent-today-wave spent-today-wave-c" aria-hidden="true" />
        <span className="spent-today-particles" aria-hidden="true">
          <i /><i /><i /><i /><i /><i /><i /><i /><i /><i />
        </span>
        <span className="spent-today-glows" aria-hidden="true"><i /><i /><i /><i /></span>
        <span className="spent-today-rings" aria-hidden="true"><i /><i /></span>
        <span className="spent-today-twinkle" aria-hidden="true">
          <i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i>
          <i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i><i>✦</i>
        </span>
        <span className="spent-today-shine" aria-hidden="true" />
        <span className="spent-today-ring" aria-hidden="true" />
        <p className="muted spent-today-label"><span className="spent-today-icon" aria-hidden="true">💸</span> {t('spentToday')}</p>
        <p className="big spent-today-amount"><AnimatedMoney value={todayTotal} currency={currency} lang={lang} /></p>
        <div className="progress" aria-hidden="true">
          <div
            className={overLimit ? 'progress-bar over' : 'progress-bar'}
            style={{ width: `${progress}%` }}
          />
        </div>
        {overLimit ? (
          <p className="over-text">
            {t('overLimit', { amount: fmt(Math.abs(remaining)), limit: fmt(dailyLimit) })}
          </p>
        ) : (
          <p className="muted">
            {t('leftOfLimit', { amount: fmt(remaining), limit: fmt(dailyLimit) })}
          </p>
        )}
        {editingLimit ? (
          <LimitForm
            currency={currency} t={t}
            initial={dailyLimit}
            onCancel={() => setEditingLimit(false)}
            onSave={handleSaveLimit}
          />
        ) : (
          <button type="button" className="link" onClick={() => setEditingLimit(true)}>
            {t('changeDailyLimit')}
          </button>
        )}
      </section>

      <section key="week" className="card home-rise" style={{ animationDelay: '0.18s' }}>
        <div className="row-between">
          <h2>{t('thisWeek')}</h2>
          <strong><AnimatedMoney value={weekTotal} currency={currency} lang={lang} /></strong>
        </div>
        {categories.map((category, idx) => (
          <div className="category-row" key={category} style={{ '--i': Math.min(idx, 8) }}>
            <span className="category-name">
              {categoryIcon(category)} {categoryLabel(category, t)}
            </span>
            <div className="bar-track" aria-hidden="true">
              <div
                className="bar"
                style={{ width: `${((categoryTotals[category] || 0) / maxCategory) * 100}%` }}
              />
            </div>
            <span className="category-amount">{fmt(categoryTotals[category] || 0)}</span>
          </div>
        ))}
      </section>

      <section key="month" className="card home-rise" style={{ animationDelay: '0.26s' }}>
        <div className="row-between"><h2>📊 {monthName}</h2><strong><AnimatedMoney value={monthTotal} currency={currency} lang={lang} /></strong></div>
        <p className="muted">{t('averagePerDay', { amount: fmt(avgPerDay) })}{monthTotal > 0 ? ` · ${t('top')}: ${categoryIcon(topCategory)} ${categoryLabel(topCategory, t)} ${fmt(monthCategoryTotals[topCategory])}` : ''}</p>
        {monthChange !== null && <p className="muted">{monthChange >= 0 ? '▲' : '▼'} {Math.abs(monthChange).toFixed(0)}% {t('vsLastMonth')} ({fmt(lastMonthTotal)})</p>}
        {categories.map((category, idx) => (
          <div className="category-row" key={category} style={{ '--i': Math.min(idx, 8) }}>
            <span className="category-name">{categoryIcon(category)} {categoryLabel(category, t)}</span>
            <div className="bar-track" aria-hidden="true"><div className="bar" style={{ width: `${((monthCategoryTotals[category] || 0) / maxMonthCategory) * 100}%` }} /></div>
            <span className="category-amount">{fmt(monthCategoryTotals[category] || 0)}</span>
          </div>
        ))}
      </section>

      <section key="report" className="card home-rise" style={{ animationDelay: '0.34s' }}>
        <button type="button" className="daily-report-toggle" aria-expanded={reportOpen}
          onClick={() => setReportOpen(!reportOpen)}>
          <span>📅 {t('dailyReport')}</span>
          <span>{reportOpen ? t('close') : t('open')} <span className={reportOpen ? 'chevron open' : 'chevron'} aria-hidden="true">▸</span></span>
        </button>
        <div className={reportOpen ? 'collapsible open' : 'collapsible'} aria-hidden={!reportOpen}>
        <div className="collapsible-inner">
        <p className="muted small">{t('last7')}</p>
        {loading ? <p className="muted">{t('loading')}</p> : dailyReports.map((report) => {
          const open = expandedDay === report.date;
          return (
            <div className="daily-report" key={report.date}>
              <button type="button" className="daily-report-head" aria-expanded={open}
                onClick={() => setExpandedDay(open ? null : report.date)}>
                <span className="daily-report-day">
                  <strong>{report.date === today ? t('today') : report.weekday}</strong>
                  <span className="muted small"> {report.dateLabel} · {report.items.length} {report.items.length === 1 ? t('expense') : t('expenses')}</span>
                </span>
                <strong className={report.total > dailyLimit ? 'over-text' : ''}>{fmt(report.total)} <span className={open ? 'chevron open' : 'chevron'} aria-hidden="true">▸</span></strong>
              </button>
              <div className="bar-track" aria-hidden="true"><div className="bar" style={{ width: `${(report.total / maxDayTotal) * 100}%` }} /></div>
              <div className={open ? 'collapsible open' : 'collapsible'} aria-hidden={!open}>
              <div className="collapsible-inner">
                <div className="daily-report-detail">
                  {report.items.length === 0 ? (
                    <p className="muted">{t('noExpensesOn', { day: report.weekday })}</p>
                  ) : report.items.map((x) => (
                    <div className="row-between daily-report-line" key={x.id}>
                      <span>{categoryIcon(x.category)} {categoryLabel(x.category, t)}{x.note ? ` · ${x.note}` : ''}</span>
                      <span>{fmt(x.amount)}</span>
                    </div>
                  ))}
                  <p className="muted small">{t('total')} {fmt(report.total)} · {report.total > dailyLimit
                    ? t('overDaily', { amount: fmt(report.total - dailyLimit), limit: fmt(dailyLimit) })
                    : t('underDaily', { amount: fmt(dailyLimit - report.total), limit: fmt(dailyLimit) })}</p>
                </div>
              </div>
              </div>
            </div>
          );
        })}
        </div>
        </div>
      </section>

      <section key="insights" className="card home-rise" style={{ animationDelay: '0.42s' }}>
        <h2>🧠 {t('insights')}</h2>
        {insights.length === 0 ? <p className="muted">{t('insightsEmpty')}</p> : insights.map((t, idx) => <p key={t} className="insight-line" style={{ '--i': Math.min(idx, 6) }}>{t}</p>)}
      </section>

      <section key="goal" className="card home-rise" style={{ animationDelay: '0.5s' }}>
        <div className="row-between"><h2>🎯 {t('savingsGoal')}</h2>{goal.amount > 0 && <strong><AnimatedMoney value={goal.saved} currency={currency} lang={lang} /> / {fmt(goal.amount)}</strong>}</div>
        {goal.amount > 0 ? (<>
          <p>{goal.name || t('myGoal')} — {Math.min(100, Math.round((goal.saved / goal.amount) * 100))}% {t('goalDone')}{goal.saved >= goal.amount ? ` ${t('goalReached')}` : ` · ${t('toGo', { amount: fmt(goal.amount - goal.saved) })}`}</p>
          <div className="progress" aria-hidden="true"><div className="progress-bar" style={{ width: `${Math.min(100, (goal.saved / goal.amount) * 100)}%` }} /></div>
        </>) : <p className="muted">{t('goalEmpty')}</p>}
        {editingGoal ? <GoalForm currency={currency} t={t} initial={goal} onCancel={() => setEditingGoal(false)} onSave={handleSaveGoal} /> : <button type="button" className="link" onClick={() => setEditingGoal(true)}>{goal.amount > 0 ? t('updateGoal') : t('setGoal')}</button>}
      </section>

      </div>

      <button key="add" type="button" className="primary add-button home-rise" style={{ animationDelay: '0.56s' }} onClick={() => setEditing('new')}>
        + {t('addExpense')}
      </button>

      {editing && (
        <ExpenseForm key="expense-form"
          currency={currency} t={t}
          online={online}
          onQueue={(item) => {
            updateQueue([...readQueue(user.id), item]);
            setEditing(null);
            setNotice(t('offlineSaveQueued'));
          }}
          user={user}
          categories={categories}
          expense={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            loadData();
          }}
          onDelete={editing === 'new' ? null : () => handleDelete(editing)}
        />
      )}

      <section key="expenses" className="home-rise home-expenses" style={{ animationDelay: '0.62s' }}>
        <h2>{t('yourExpenses')}</h2>
        {loading && allExpenses.length === 0 ? (
          <p className="muted">{t('loadingExpenses')}</p>
        ) : allExpenses.length === 0 ? (
          <div className="card empty">
            <p>{t('noExpensesYet')}</p>
            <p className="muted">{t('noExpensesHint')}</p>
          </div>
        ) : (
          grouped.map(([date, items]) => (
            <div key={date}>
              <h3 className="day-label">
                {friendlyDayLabel(date, t, locale)}
                <span className="muted">
                  {' '}
                  · {fmt(items.reduce((s, x) => s + Number(x.amount), 0))}
                </span>
              </h3>
              <ul className="expense-list">
                {items.map((expense, idx) => (
                  <li key={expense.id} className="expense-li" style={{ '--i': Math.min(idx, 10) }}>
                    <button
                      type="button"
                      className={freshIds.has(expense.id) ? 'expense-item fresh' : 'expense-item'}
                      onClick={() => (expense.queued ? setNotice(t('queuedBadge')) : setEditing(expense))}
                      title="Tap to edit or delete"
                    >
                      <span className="expense-main">
                        {categoryIcon(expense.category)} {categoryLabel(expense.category, t)}
                        {expense.note ? <span className="muted"> · {expense.note}</span> : null}
                        {expense.queued ? <span className="queued-badge">⏳ {t('queuedBadge')}</span> : null}
                      </span>
                      <strong>{fmt(expense.amount)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </section>

      <YourData
        user={user} t={t} online={online}
        expenses={allExpenses}
        dailyLimit={dailyLimit} goal={goal}
        currency={currency} lang={lang}
        setLang={setLang} setCurrency={setCurrency}
        onRestored={() => { updateQueue(readQueue(user.id)); loadData({ silent: true }); }}
        onAccountDeleted={onAccountDeleted}
      />
    </main>
  );
}

// ---- Your data: backup download, restore, account deletion ----
function YourData({ user, t, online, expenses, dailyLimit, goal, currency, lang, setLang, setCurrency, onRestored, onAccountDeleted }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);
  const [restoreSettings, setRestoreSettings] = useState(true);
  const [busy, setBusy] = useState(false);
  const [dataOpen, setDataOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);
  const fileRef = useRef(null);

  const providers = user.identities?.map((i) => i.provider)
    ?? user.app_metadata?.providers
    ?? [user.app_metadata?.provider].filter(Boolean);
  // Password re-entry only for email-only accounts; Google users are
  // not locked out of deletion (they have no app password).
  const needsPassword = providers.includes('email') && !providers.includes('google');

  function downloadBackup() {
    const backup = buildBackup({ expenses, dailyLimit, goal, currency, language: lang });
    downloadTextFile(
      `daily-expense-buddy-backup-${toLocalDateString()}.json`,
      JSON.stringify(backup, null, 2),
    );
    setError('');
    setMessage(t('backupDone'));
  }

  function downloadCsv() {
    downloadTextFile(
      `daily-expense-buddy-expenses-${toLocalDateString()}.csv`,
      expensesToCsv(expenses),
      'text/csv',
    );
    setError('');
    setMessage(t('backupDone'));
  }

  async function onFileChosen(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMessage('');
    setError('');
    setPreview(null);
    if (file.size > MAX_BACKUP_BYTES) { setError(t('restoreTooBig')); return; }
    try {
      const parsed = parseBackup(await file.text());
      setPreview(parsed);
    } catch (err) {
      setError(err.message === 'tooBig' ? t('restoreTooBig') : t('restoreInvalid'));
    }
  }

  async function insertRestored(rows) {
    for (let i = 0; i < rows.length; i += 500) {
      const batch = rows.slice(i, i + 500).map((x) => ({ ...x, user_id: user.id }));
      const { error: insertError } = await supabase.from('expenses').insert(batch);
      if (insertError) throw insertError;
    }
  }

  async function doRestore(mode) {
    if (!preview || busy) return;
    if (!online) { setError(t('offlineRetry')); return; }
    if (mode === 'replace' && !window.confirm(t('restoreConfirmReplace'))) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      let rows = preview.expenses;
      let skipped = 0;
      if (mode === 'merge') {
        // Skip exact duplicates (same date+amount+category+note),
        // counting repeats so two identical real expenses both survive.
        const existing = new Map();
        for (const x of expenses) {
          const sig = expenseSignature(x);
          existing.set(sig, (existing.get(sig) || 0) + 1);
        }
        rows = [];
        for (const x of preview.expenses) {
          const sig = expenseSignature(x);
          if ((existing.get(sig) || 0) > 0) {
            existing.set(sig, existing.get(sig) - 1);
            skipped += 1;
          } else {
            rows.push(x);
          }
        }
        await insertRestored(rows);
      } else {
        // Replace safely: insert the restored rows FIRST, then delete
        // the old server rows, so a failed insert never loses data.
        const { data: oldRows, error: oldError } = await supabase
          .from('expenses').select('id').eq('user_id', user.id);
        if (oldError) throw oldError;
        await insertRestored(rows);
        const oldIds = (oldRows ?? []).map((r) => r.id);
        for (let i = 0; i < oldIds.length; i += 200) {
          const { error: delError } = await supabase
            .from('expenses').delete().eq('user_id', user.id)
            .in('id', oldIds.slice(i, i + 200));
          if (delError) throw delError;
        }
        writeQueue(user.id, []);
      }
      if (restoreSettings && preview.settings.dailyLimit) {
        const { error: settingsError } = await supabase.from('user_settings').upsert({
          user_id: user.id,
          daily_limit: preview.settings.dailyLimit,
          goal_name: preview.settings.goal.name,
          goal_amount: preview.settings.goal.amount,
          goal_saved: preview.settings.goal.saved,
        }, { onConflict: 'user_id' });
        if (settingsError) throw settingsError;
      }
      if (preview.preferences.currency && CURRENCY_CODES.has(preview.preferences.currency)) {
        setCurrency(preview.preferences.currency);
      }
      if (preview.preferences.language && LANGUAGE_CODES.has(preview.preferences.language)) {
        setLang(preview.preferences.language);
      }
      setPreview(null);
      setMessage(
        t('restoreDone', { n: rows.length })
        + (skipped > 0 ? ` ${t('restoreSkipped', { n: skipped })}` : ''),
      );
      onRestored();
    } catch (err) {
      setError(isNetworkError(err) ? t('offlineRetry') : t('restoreInvalid'));
    } finally {
      setBusy(false);
    }
  }

  async function doDeleteAccount() {
    if (deleting || deleteText !== 'DELETE') return;
    if (!online) { setError(t('offlineRetry')); return; }
    setDeleting(true);
    setError('');
    try {
      if (needsPassword) {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: user.email,
          password: deletePassword,
        });
        if (authError) {
          setError(t('deleteWrongPassword'));
          setDeleting(false);
          return;
        }
      }
      // Full deletion via SECURITY DEFINER RPC (deletes data + the
      // auth user). Until the owner runs the one-time SQL, the RPC
      // does not exist: fall back to deleting all data rows from the
      // client and signing out, with an honest message.
      const { error: rpcError } = await supabase.rpc('delete_my_account');
      let fullDelete = !rpcError;
      if (rpcError) {
        const { error: expError } = await supabase
          .from('expenses').delete().eq('user_id', user.id);
        const { error: setError2 } = expError
          ? { error: expError }
          : await supabase.from('user_settings').delete().eq('user_id', user.id);
        if (expError || setError2) throw expError || setError2;
        fullDelete = false;
      }
      clearUserLocal(user.id);
      try {
        window.localStorage.removeItem(CURRENCY_STORAGE_KEY);
        window.localStorage.removeItem(LANGUAGE_STORAGE_KEY);
      } catch { /* ignore */ }
      try { await supabase.auth.signOut({ scope: 'global' }); } catch { /* session may already be gone */ }
      onAccountDeleted(fullDelete ? 'deleteDone' : 'deleteDataOnly');
    } catch (err) {
      setError(t('deleteFailed'));
      setDeleting(false);
    }
  }

  return (
    <section className="card home-rise your-data" style={{ animationDelay: '0.68s' }}>
      <button type="button" className="daily-report-toggle your-data-toggle" aria-expanded={dataOpen}
        onClick={() => setDataOpen(!dataOpen)}>
        <span>💾 {t('yourData')}</span>
        <span>{dataOpen ? t('close') : t('open')} <span className={dataOpen ? 'chevron open' : 'chevron'} aria-hidden="true">▸</span></span>
      </button>
      <div className={dataOpen ? 'collapsible open' : 'collapsible'} aria-hidden={!dataOpen}>
      <div className="collapsible-inner your-data-body">
      <p className="muted small your-data-hint">{t('yourDataHint')}</p>
      {message && <p className="notice success alert-slide" role="status">{message}</p>}
      {error && <p className="notice error alert-slide" role="alert">{error}</p>}
      <div className="data-actions">
        <button type="button" className="ghost data-btn" onClick={downloadBackup}>
          ⬇️ {t('downloadBackup')}
        </button>
        <button type="button" className="ghost data-btn" onClick={downloadCsv}>
          ⬇️ {t('downloadCsv')}
        </button>
        <button
          type="button" className="ghost data-btn"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          ⬆️ {t('restoreBackup')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="visually-hidden"
          aria-label={t('restoreBackup')}
          onChange={onFileChosen}
        />
      </div>
      <p className="muted small">{t('restoreHint')}</p>

      {preview && (
        <div className="restore-preview">
          <p><strong>{t('restorePreview', { n: preview.expenses.length, from: preview.from, to: preview.to })}</strong></p>
          <label className="restore-settings-check">
            <input
              type="checkbox"
              checked={restoreSettings}
              onChange={(e) => setRestoreSettings(e.target.checked)}
            />
            {t('restoreSettings')}
          </label>
          <div className="data-actions">
            <button type="button" className="primary small-btn" disabled={busy} onClick={() => doRestore('merge')}>
              {busy ? t('restoreWorking') : t('restoreMerge')}
            </button>
            <button type="button" className="ghost data-btn danger-outline" disabled={busy} onClick={() => doRestore('replace')}>
              {t('restoreReplace')}
            </button>
            <button type="button" className="ghost data-btn" disabled={busy} onClick={() => setPreview(null)}>
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      <div className="danger-zone">
        <button
          type="button" className="danger-link"
          onClick={() => { setDeleteOpen(true); setDeleteText(''); setDeletePassword(''); setError(''); }}
        >
          🗑️ {t('deleteAccount')}
        </button>
      </div>
      </div>
      </div>

      {deleteOpen && (
        <div
          className="manual-overlay delete-overlay"
          role="dialog" aria-modal="true" aria-label={t('deleteAccountTitle')}
          onClick={() => !deleting && setDeleteOpen(false)}
        >
          <div className="delete-panel" onClick={(e) => e.stopPropagation()}>
            <h2>⚠️ {t('deleteAccountTitle')}</h2>
            <p>{t('deleteAccountMsg')}</p>
            <button type="button" className="ghost data-btn" onClick={downloadBackup}>
              ⬇️ {t('deleteBackupFirst')}
            </button>
            {needsPassword && (
              <label>
                {t('deletePassword')}
                <input
                  type="password"
                  autoComplete="current-password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                />
              </label>
            )}
            <label>
              {t('typeDelete')}
              <input
                type="text"
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck="false"
                placeholder="DELETE"
                value={deleteText}
                onChange={(e) => setDeleteText(e.target.value)}
              />
            </label>
            {error && <p className="notice error" role="alert">{error}</p>}
            <div className="data-actions">
              <button
                type="button" className="danger-btn"
                disabled={deleting || deleteText !== 'DELETE' || (needsPassword && !deletePassword)}
                onClick={doDeleteAccount}
              >
                {deleting ? t('deleting') : t('deleteForever')}
              </button>
              <button type="button" className="ghost data-btn" disabled={deleting} onClick={() => setDeleteOpen(false)}>
                {t('cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function LimitForm({ currency = 'INR', t, initial, onCancel, onSave }) {
  const [value, setValue] = useState(String(initial));
  const [error, setError] = useState('');

  function handleSubmit(e) {
    e.preventDefault();
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError(t('errorLimit', { amount: formatMoney(0, currency) }));
      return;
    }
    onSave(amount);
  }

  return (
    <form onSubmit={handleSubmit} className="inline-form sheet-form">
      <label>
        {t('dailyLimit')} ({currencySymbol(currency)})
        <input
          type="number"
          inputMode="decimal"
          min="1"
          step="any"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      {error && <p className="notice error">{error}</p>}
      <div className="row">
        <button type="submit" className="primary small-btn">{t('saveLimit')}</button>
        <button type="button" className="ghost" onClick={onCancel}>{t('cancel')}</button>
      </div>
    </form>
  );
}

function ExpenseForm({ currency = 'INR', t, online = true, onQueue, user, expense, categories = DEFAULT_CATEGORIES, onCancel, onSaved, onDelete }) {
  const [amount, setAmount] = useState(expense ? String(expense.amount) : '');
  const [category, setCategory] = useState(expense?.category ?? 'Food');
  const [customCategory, setCustomCategory] = useState('');
  const [note, setNote] = useState(expense?.note ?? '');
  const [date, setDate] = useState(expense?.expense_date ?? toLocalDateString());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) {
      setError(t('errorAmount', { amount: formatMoney(0, currency) }));
      return;
    }
    // Typing a name under Other creates a new category: the expense is
    // saved with that name (not Other), so it joins the category list.
    let finalCategory = category;
    if (category === 'Other' && customCategory.trim()) {
      const typed = normalizeCategoryName(customCategory);
      finalCategory =
        categories.find((c) => c.toLowerCase() === typed.toLowerCase()) ?? typed;
    }
    // New expense while offline: save it in the on-device queue; it
    // syncs automatically when internet returns. Editing needs a
    // connection so changes are never silently lost.
    if (!expense && !online && onQueue) {
      onQueue({
        id: crypto.randomUUID(),
        user_id: user.id,
        amount: value,
        category: finalCategory,
        note: note.trim(),
        expense_date: date,
      });
      return;
    }
    if (expense && !online) {
      setError(t('offlineRetry'));
      return;
    }
    setBusy(true);
    setError('');
    const payload = {
      user_id: user.id,
      amount: value,
      category: finalCategory,
      note: note.trim(),
      expense_date: date,
    };
    // Client-generated UUID for new rows: if the response is lost and
    // the expense is queued for sync, the retry reuses the same id and
    // cannot create a duplicate.
    const newId = expense ? null : crypto.randomUUID();
    const result = expense
      ? await supabase
          .from('expenses')
          .update(payload)
          .eq('id', expense.id)
          .eq('user_id', user.id)
      : await supabase.from('expenses').insert({ id: newId, ...payload });

    setBusy(false);
    if (result.error && !expense && onQueue && isNetworkError(result.error)) {
      onQueue({ id: newId, ...payload });
      return;
    }
    if (result.error) {
      const msg = result.error.message || '';
      setError(
        /category/i.test(msg) && /check|constraint/i.test(msg)
          ? 'New categories need one small database update first — please try again after it is done.'
          : `Could not save: ${msg}`,
      );
      return;
    }
    onSaved();
  }

  return (
    <section className="card form-card sheet-form">
      <h2>{expense ? t('editExpense') : t('addExpense')}</h2>
      <form onSubmit={handleSubmit}>
        <label>
          {t('amount')} ({currencySymbol(currency)})
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 40"
          />
        </label>
        <div className="quick-row">
          {[10, 20, 50, 100].map((n) => (
            <button
              key={n}
              type="button"
              className="chip"
              onClick={() => setAmount(String((Number(amount) || 0) + n))}
            >
              +{formatMoney(n, currency)}
            </button>
          ))}
        </div>

        <p className="field-label">{t('category')}</p>
        <div className="chip-row">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              className={category === c ? 'chip selected' : 'chip'}
              onClick={() => setCategory(c)}
            >
              {categoryIcon(c)} {categoryLabel(c, t)}
            </button>
          ))}
        </div>
        {category === 'Other' && (
          <label className="custom-cat-field">
            {t('newCategory')}
            <input
              type="text"
              value={customCategory}
              onChange={(e) => setCustomCategory(e.target.value)}
              placeholder={t('newCategoryPlaceholder')}
              maxLength={30}
            />
            <span className="muted small">{t('newCategoryHint')}</span>
          </label>
        )}

        <label>
          {t('noteOptional')}
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('notePlaceholder')}
            maxLength={120}
          />
        </label>
        <label>
          {t('date')}
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>

        {error && <p className="notice error">{error}</p>}

        <div className="row">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? t('saving') : expense ? t('saveChanges') : t('saveExpense')}
          </button>
          <button type="button" className="ghost" onClick={onCancel}>
            Cancel
          </button>
        </div>
        {onDelete && (
          <button type="button" className="danger-link" onClick={onDelete}>
            {t('deleteExpense')}
          </button>
        )}
      </form>
    </section>
  );
}


function GoalForm({ currency = 'INR', t, initial, onCancel, onSave }) {
  const [name, setName] = useState(initial.name || '');
  const [amount, setAmount] = useState(initial.amount ? String(initial.amount) : '');
  const [saved, setSaved] = useState(initial.saved ? String(initial.saved) : '');
  function handleSubmit(e) { e.preventDefault(); onSave({ name: name.trim(), amount: Number(amount) || 0, saved: Number(saved) || 0 }); }
  return (
    <form onSubmit={handleSubmit} className="inline-form sheet-form">
      <label>{t('goalName')}<input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('goalNamePlaceholder')} maxLength={60} /></label>
      <label>{t('goalAmount')} ({currencySymbol(currency)})<input type="number" inputMode="decimal" min="1" step="any" required value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 15000" /></label>
      <label>{t('savedSoFar')} ({currencySymbol(currency)})<input type="number" inputMode="decimal" min="0" step="any" value={saved} onChange={(e) => setSaved(e.target.value)} placeholder="e.g. 2000" /></label>
      <div className="row"><button type="submit" className="primary small-btn">{t('saveGoal')}</button><button type="button" className="ghost" onClick={onCancel}>{t('cancel')}</button></div>
    </form>
  );
}
