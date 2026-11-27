// Общие вещи: клиент Supabase, маршрутизатор, помощники интерфейса.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { t, getLang, setLang } from './i18n.js';

// Ссылки из писем читаем ДО создания клиента — он сам заберёт токены и очистит адрес.
const initialHash = new URLSearchParams(location.hash.slice(1));
const initialQuery = new URLSearchParams(location.search);
export const state = {
  recoveryMode: initialHash.get('type') === 'recovery',
  linkError: initialHash.get('error_code') || initialQuery.get('error_code'),
  route: null, param: null, flash: null, pendingEmail: null,
};
export const BASE_URL = location.origin + location.pathname;

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
});

export const view = document.getElementById('view');
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export { t, getLang, setLang };

export function errText(e) {
  const m = (e?.message || '').toLowerCase();
  const code = e?.code || '';
  if (!navigator.onLine || m.includes('failed to fetch') || m.includes('network')) return t('err_network');
  if (code === 'invalid_credentials' || m.includes('invalid login')) return t('err_invalid_login');
  if (code === 'email_not_confirmed' || m.includes('not confirmed')) return t('err_not_confirmed');
  if (code === 'user_already_exists' || m.includes('already registered')) return t('err_exists');
  if (code === 'over_email_send_rate_limit' || code === 'over_request_rate_limit' || m.includes('rate limit') || m.includes('security purposes')) return t('err_rate');
  if (code === 'weak_password' || m.includes('weak')) return t('err_weak');
  if (code === 'same_password' || m.includes('should be different')) return t('err_same');
  if (code === 'otp_expired' || m.includes('expired')) return t('err_link');
  if (m.includes('name_required')) return t('err_name');
  if (m.includes('avatar_not_allowed')) return t('err_photo');
  if (m.includes('payload too large') || m.includes('exceeded the maximum')) return t('err_photo_big');
  if (m.includes('mime type') || m.includes('invalid_mime')) return t('err_photo_type');
  return t('err_generic', { msg: e?.message || '?' });
}

export const logo = `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="28" fill="var(--brand)"/><path d="M27 70V31l23 27 23-27v39" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

export function langMini() {
  const l = getLang();
  return `<div class="mini" role="group" aria-label="${esc(t('language'))}">
    <button type="button" data-lang="ru" aria-pressed="${l === 'ru'}">RU</button>
    <button type="button" data-lang="et" aria-pressed="${l === 'et'}">ET</button></div>`;
}
export function langPicker() {
  const l = getLang();
  return `<div class="seg" role="group" aria-label="${esc(t('language'))}">
    <button type="button" data-lang="ru" aria-pressed="${l === 'ru'}">Русский</button>
    <button type="button" data-lang="et" aria-pressed="${l === 'et'}">Eesti</button></div>`;
}
export function takeFlash() {
  const f = state.flash; state.flash = null;
  return f ? `<div class="flash ${f.type}" role="status">${esc(f.text)}</div>` : '';
}
export function field(id, label, type = 'text', attrs = '') {
  return `<label class="field"><span>${esc(label)}</span><input id="${id}" name="${id}" type="${type}" ${attrs}></label>`;
}
export function showMsg(container, text, type = 'err') {
  let box = container.querySelector(':scope > .flash');
  if (!box) { box = document.createElement('div'); container.prepend(box); }
  box.className = 'flash ' + type; box.setAttribute('role', type === 'err' ? 'alert' : 'status'); box.textContent = text;
  box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
export const showError = (form, text) => showMsg(form, text, 'err');

export async function withBusy(btn, fn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = t('loading');
  try { await fn(); } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}

// Шапка для экранов внутри приложения
export function topbar(title = '', { back = null } = {}) {
  return `<header class="bar">
    ${back ? `<a class="icon-btn" href="#${esc(back)}" aria-label="${esc(t('back'))}">←</a>` : `<a class="bar-brand" href="#me">${logo}<span>МОГУ</span></a>`}
    <div class="bar-title">${esc(title)}</div>
    ${langMini()}
  </header>`;
}

// ---------- Маршрутизатор ----------
export const routes = {};          // имя → функция(param)
export const PUBLIC = new Set(['login', 'register', 'forgot', 'check']);
export const HOME = 'me';

export function go(route) {
  if (location.hash !== '#' + route) history.replaceState(null, '', '#' + route);
  return render(route);
}
export async function render(full) {
  let [route, param] = String(full || '').split('/');
  const { data: { session } } = await sb.auth.getSession();
  if (state.recoveryMode && session) route = 'reset';
  else if (session && (PUBLIC.has(route) || !routes[route])) route = HOME;
  else if (!session && !PUBLIC.has(route)) { route = 'login'; param = undefined; }
  const target = route + (param ? '/' + param : '');
  if ('#' + target !== location.hash) history.replaceState(null, '', '#' + target);
  state.route = route; state.param = param || null;
  await routes[route](param);
  window.scrollTo(0, 0);
}
export const rerender = () => render(state.route + (state.param ? '/' + state.param : ''));

// ---------- Данные, которые нужны многим экранам ----------
let citiesCache = null;
export async function getCities() {
  if (citiesCache) return citiesCache;
  const { data, error } = await sb.from('cities').select('id, name_ru, name_et').order('sort_order');
  if (error) throw error;
  citiesCache = data; return data;
}
export const cityName = (c) => (c ? (getLang() === 'et' ? c.name_et : c.name_ru) : '');

export function avatarHtml(p, size = 'md') {
  const name = p?.display_name || '?';
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
  return p?.avatar_url
    ? `<img class="ava ${size}" src="${esc(p.avatar_url)}" alt="" loading="lazy">`
    : `<span class="ava ${size} ph" aria-hidden="true">${esc(initials)}</span>`;
}

export function fmtDate(iso) {
  try { return new Date(iso).toLocaleDateString(getLang() === 'et' ? 'et-EE' : 'ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }); }
  catch { return ''; }
}
