// Общие вещи: клиент Supabase, маршрутизатор, помощники интерфейса.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
export { SUPABASE_URL };
import { t, getLang, setLang } from './i18n.js';

// Ссылки из писем читаем ДО создания клиента — он сам заберёт токены и очистит адрес.
const initialHash = new URLSearchParams(location.hash.slice(1));
const initialQuery = new URLSearchParams(location.search);
export const state = {
  recoveryMode: initialHash.get('type') === 'recovery',
  linkError: initialHash.get('error_code') || initialQuery.get('error_code'),
  route: null, param: null, flash: null, pendingEmail: null, cleanup: [], unread: 0,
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
  if (m.includes('too_many_images')) return t('err_too_many_photos');
  if (m.includes('text_not_allowed')) return t('err_text_not_allowed');
  if (m.includes('too_many_messages')) return t('err_too_many_messages');
  if (m.includes('review_requires_conversation')) return t('err_review_needs_chat');
  if (m.includes('user_unavailable') || m.includes('account_blocked')) return t('err_user_unavailable');
  if (m.includes('cannot_message_self')) return t('err_self_message');
  if (m.includes('profile_contacts_phone_check') || m.includes('profile_contacts_whatsapp_check') || m.includes('pc_phone') || m.includes('pc_whatsapp')) return t('err_phone');
  if (m.includes('profile_contacts_telegram_check') || m.includes('pc_telegram')) return t('err_telegram');
  if (m.includes('image_path_not_allowed')) return t('err_photo');
  if (m.includes('row-level security') || code === '42501') return t('err_forbidden');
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
    ${back ? `<a class="icon-btn" href="#${esc(back)}" data-back aria-label="${esc(t('back'))}">←</a>` : `<a class="bar-brand" href="#home">${logo}<span>МОГУ</span></a>`}
    <div class="bar-title">${esc(title)}</div>
    ${state.guest ? `<a class="btn small login-btn" href="#login">${esc(t('btn_login'))}</a>` : ''}
    ${langMini()}
  </header>`;
}

// ---------- Маршрутизатор ----------
export const routes = {};          // имя → функция(param)
export const PUBLIC = new Set(['login', 'register', 'forgot', 'check']);
export const OPEN = new Set(['terms']); // доступны и гостю, и вошедшему
export const GUEST_OK = new Set(['home', 'find', 'l', 'u', 'terms']); // гость может смотреть, но не действовать
export const HOME = 'home';

// go(route) — заменить текущую страницу (после отправки формы и т. п.);
// go(route, true) — добавить шаг в историю, чтобы «Назад» вернул сюда.
export function go(route, push = false) {
  if (push && location.hash !== '#' + route) { location.hash = route; return; } // render вызовет hashchange
  if (location.hash !== '#' + route) history.replaceState(null, '', '#' + route);
  return render(route);
}
export async function render(full) {
  let [route, param] = String(full || '').split('/');
  const { data: { session } } = await sb.auth.getSession();
  for (const fn of state.cleanup.splice(0)) { try { fn(); } catch {} } // закрыть подписки прошлого экрана
  if (state.recoveryMode && session) route = 'reset';
  else if (OPEN.has(route)) { /* доступно всем */ }
  else if (session && (PUBLIC.has(route) || !routes[route])) route = HOME;
  else if (!session && !routes[route]) { route = HOME; param = undefined; }
  else if (!session && !PUBLIC.has(route) && !GUEST_OK.has(route)) {
    state.afterLogin = route + (param ? '/' + param : ''); // вернуть сюда после входа
    state.flash = state.flash || { type: 'ok', text: t('login_needed') };
    route = 'login'; param = undefined;
  }
  // заблокированный аккаунт не пускаем ни на один экран (проверка раз за сессию)
  if (session && !PUBLIC.has(route) && !OPEN.has(route) && route !== 'reset' && state.checkedUid !== session.user.id) {
    const { data: acc } = await sb.from('users').select('is_blocked, language, role').eq('id', session.user.id).maybeSingle();
    state.role = acc?.role || 'user';
    if (acc?.is_blocked) {
      await sb.auth.signOut();
      state.flash = { type: 'err', text: t('err_blocked') };
      route = 'login'; param = undefined;
    } else {
      state.checkedUid = session.user.id;
      if (acc?.language && acc.language !== getLang() && !sessionStorage.getItem('mogu_lang_synced')) {
        setLang(acc.language); sessionStorage.setItem('mogu_lang_synced', '1');
      }
    }
  }
  const target = route + (param ? '/' + param : '');
  if ('#' + target !== location.hash) history.replaceState(null, '', '#' + target);
  state.route = route; state.param = param || null; state.guest = !session;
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

// ---------- Нижнее меню ----------
const NAV = [
  ['home', 'nav_home', '<path d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4.5v-5.5h-5V21H5a1 1 0 0 1-1-1z"/>'],
  ['find', 'nav_find', '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>'],
  ['new', 'nav_create', '<rect x="4" y="4" width="16" height="16" rx="5"/><path d="M12 8.5v7M8.5 12h7"/>'],
  ['chats', 'nav_chats', '<path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4.5 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>'],
  ['me', 'nav_profile', '<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20.5c1.2-4 4-6 7.5-6s6.3 2 7.5 6"/>'],
];
export function bottomNav(active) {
  const on = (href) => href === active || active.startsWith(href + '/');
  return `<nav class="tabbar" aria-label="${esc(t('menu'))}">${NAV.map(([href, key, icon]) => `
    <a href="#${href}" class="${on(href) ? 'on' : ''}" ${on(href) ? 'aria-current="page"' : ''}>
      <svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${esc(t(key))}</span>
      ${href === 'chats' ? `<b class="nbadge" data-unread ${state.unread ? '' : 'hidden'}>${state.unread > 99 ? '99+' : state.unread || ''}</b>` : ''}</a>`).join('')}</nav>`;
}
export function setUnread(n) {
  state.unread = n;
  document.querySelectorAll('[data-unread]').forEach((b) => { b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n); });
}

// ---------- Справочник категорий ----------
let catsCache = null;
export async function getCategories() {
  if (catsCache) return catsCache;
  const { data, error } = await sb.from('categories').select('id, slug, name_ru, name_et, icon, sort_order').eq('is_active', true).order('sort_order');
  if (error) throw error;
  catsCache = data; return data;
}
export const catName = (c) => (c ? (getLang() === 'et' ? c.name_et : c.name_ru) : '');

// ---------- Объявления: общие помощники ----------
export const imgUrl = (path) => `${SUPABASE_URL}/storage/v1/object/public/listing-images/${path.split('/').map(encodeURIComponent).join('/')}`;
export function priceText(l) {
  const n = l.price != null ? new Intl.NumberFormat(getLang() === 'et' ? 'et-EE' : 'ru-RU', { maximumFractionDigits: 2 }).format(l.price) + ' €' : '';
  switch (l.price_type) {
    case 'free': return t('price_free');
    case 'fixed': return n || t('price_negotiable');
    case 'from': return n ? t('price_from', { n }) : t('price_negotiable');
    default: return t('price_negotiable');
  }
}
export function timeAgo(iso) {
  const sec = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat(getLang() === 'et' ? 'et' : 'ru', { numeric: 'auto' });
  if (sec < 60) return t('just_now');
  if (sec < 3600) return rtf.format(-Math.floor(sec / 60), 'minute');
  if (sec < 86400) return rtf.format(-Math.floor(sec / 3600), 'hour');
  if (sec < 86400 * 7) return rtf.format(-Math.floor(sec / 86400), 'day');
  return new Date(iso).toLocaleDateString(getLang() === 'et' ? 'et-EE' : 'ru-RU', { day: 'numeric', month: 'short' });
}
export const LISTING_COLS = 'id, user_id, type, title, description, category_id, city_id, price_type, price, exchange_ok, remote_ok, deadline, status, moderation_note, views_count, pinned_until, created_at, updated_at, images:listing_images(id, storage_path, thumb_path, sort_order), author:profiles!listings_user_id_fkey(id, display_name, avatar_url, rating_avg, rating_count, city_id)';
export const sortImages = (l) => { l.images = (l.images || []).slice().sort((a, b) => a.sort_order - b.sort_order); return l; };

export const isPinned = (l) => !!l.pinned_until && new Date(l.pinned_until) > new Date();
export const isAdmin = () => state.role === 'admin' || state.role === 'moderator';

export function listingCard(l, cats, cities) {
  sortImages(l);
  const cat = cats.find((c) => c.id === l.category_id);
  const city = cities.find((c) => c.id === l.city_id);
  const img = l.images[0];
  const status = l.status !== 'active' ? `<span class="pill st-${esc(l.status)}">${esc(t('status_' + l.status))}</span>` : '';
  return `<a class="lcard${isPinned(l) ? ' pinned' : ''}" href="#l/${esc(l.id)}">
    <div class="thumb">${img ? `<img src="${esc(imgUrl(img.thumb_path || img.storage_path))}" alt="" loading="lazy">` : `<span class="cat-ico" aria-hidden="true">${esc(cat?.icon || '•')}</span>`}
      ${l.images.length > 1 ? `<span class="count">${l.images.length}</span>` : ''}</div>
    <div class="lbody">
      <div class="lmeta">${isPinned(l) ? `<span class="pill pin">${esc(t('pinned'))}</span>` : ''}<span class="pill ${l.type}">${esc(t(l.type === 'offer' ? 'type_offer' : 'type_request'))}</span>${status}${l.exchange_ok ? `<span class="pill ex">${esc(t('exchange_short'))}</span>` : ''}</div>
      <div class="ltitle">${esc(l.title)}</div>
      <div class="lprice">${esc(l.type === 'request' && l.price_type === 'fixed' && l.price != null ? t('budget_n', { p: priceText(l) }) : priceText(l))}</div>
      <div class="lsub">${esc([city ? cityName(city) : '', timeAgo(l.created_at)].filter(Boolean).join(' · '))}</div>
    </div></a>`;
}

// Сжатие фото на телефоне: длинная сторона ≤ max, JPEG
export async function fitJpeg(file, max = 1280, quality = 0.82) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(file);
    bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
  }
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(bmp, 0, 0, w, h);
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/jpeg', quality));
}

export async function myId() {
  const { data: { session } } = await sb.auth.getSession();
  return session?.user?.id || null;
}
