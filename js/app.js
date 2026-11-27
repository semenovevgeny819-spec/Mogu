import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm';
import { SUPABASE_URL, SUPABASE_KEY } from './config.js';
import { t, getLang, setLang } from './i18n.js';

// ---------- Ссылки из писем (подтверждение почты / сброс пароля) ----------
// Читаем адрес ДО создания клиента: Supabase сам заберёт токены и очистит адрес.
const initialHash = new URLSearchParams(location.hash.slice(1));
const initialQuery = new URLSearchParams(location.search);
let recoveryMode = initialHash.get('type') === 'recovery';
const linkError = initialHash.get('error_code') || initialQuery.get('error_code');
const BASE_URL = location.origin + location.pathname;

export const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' },
});

const view = document.getElementById('view');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
let currentRoute = null;
let flash = null;
let pendingEmail = null; // {type:'ok'|'err', text}

// ---------- Ошибки Supabase → понятный текст ----------
function errText(e) {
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
  return t('err_generic', { msg: e?.message || '?' });
}

// ---------- Шаблоны ----------
const logo = `<svg class="mark" viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="28" fill="var(--brand)"/><path d="M27 70V31l23 27 23-27v39" fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function shell(title, body, { back = false } = {}) {
  const msg = flash ? `<div class="flash ${flash.type}" role="status">${esc(flash.text)}</div>` : '';
  flash = null;
  return `
    <section class="auth">
      <div class="top"><div class="brand">${logo}<div><div class="word">МОГУ</div><div class="tag">${esc(t('tagline'))}</div></div></div>${langMini()}</div>
      <h1>${esc(title)}</h1>
      ${msg}
      ${body}
      ${back ? `<a class="link" href="#login">${esc(t('link_back'))}</a>` : ''}
    </section>`;
}

const field = (id, label, type = 'text', attrs = '') =>
  `<label class="field"><span>${esc(label)}</span><input id="${id}" name="${id}" type="${type}" ${attrs}></label>`;

function langMini() {
  const l = getLang();
  return `<div class="mini" role="group" aria-label="${esc(t('language'))}">
    <button type="button" data-lang="ru" aria-pressed="${l === 'ru'}">RU</button>
    <button type="button" data-lang="et" aria-pressed="${l === 'et'}">ET</button></div>`;
}

function langPicker() {
  const l = getLang();
  return `<div class="seg" role="group" aria-label="${esc(t('language'))}">
    <button type="button" data-lang="ru" aria-pressed="${l === 'ru'}">Русский</button>
    <button type="button" data-lang="et" aria-pressed="${l === 'et'}">Eesti</button></div>`;
}

function showError(form, text) {
  let box = form.querySelector('.flash');
  if (!box) { box = document.createElement('div'); form.prepend(box); }
  box.className = 'flash err'; box.setAttribute('role', 'alert'); box.textContent = text;
}

async function withBusy(btn, fn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = t('loading');
  try { await fn(); } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}

// ---------- Экраны ----------
const screens = {
  login() {
    view.innerHTML = shell(t('login_title'), `
      <form id="f" novalidate>
        ${field('email', t('email'), 'email', 'autocomplete="email" inputmode="email" required')}
        ${field('password', t('password'), 'password', 'autocomplete="current-password" required')}
        <button class="btn" type="submit">${esc(t('btn_login'))}</button>
        <div class="resend" hidden><button type="button" class="btn ghost" id="resend">${esc(t('btn_resend'))}</button></div>
      </form>
      <a class="link" href="#forgot">${esc(t('link_forgot'))}</a>
      <a class="link strong" href="#register">${esc(t('link_register'))}</a>`);
    const f = view.querySelector('#f');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = f.email.value.trim().toLowerCase(), password = f.password.value;
      if (!email || !password) return showError(f, t('err_required'));
      await withBusy(f.querySelector('[type=submit]'), async () => {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) {
          showError(f, errText(error));
          if (error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message)) {
            const r = f.querySelector('.resend'); r.hidden = false;
            r.querySelector('button').onclick = () => resend(email, f);
          }
          return;
        }
        // успешный вход → onAuthStateChange откроет главную
      });
    });
  },

  register() {
    view.innerHTML = shell(t('register_title'), `
      <form id="f" novalidate>
        ${field('name', t('name'), 'text', 'autocomplete="given-name" maxlength="60" required')}
        ${field('email', t('email'), 'email', 'autocomplete="email" inputmode="email" required')}
        ${field('password', t('password'), 'password', `autocomplete="new-password" minlength="8" required aria-describedby="ph"`)}
        <small id="ph" class="hint">${esc(t('hint_password'))}</small>
        ${field('password2', t('password_repeat'), 'password', 'autocomplete="new-password" required')}
        <div class="field"><span>${esc(t('language'))}</span>${langPicker()}</div>
        <label class="check"><input type="checkbox" id="agree"> <span>${esc(t('agree'))}</span></label>
        <button class="btn" type="submit">${esc(t('btn_register'))}</button>
      </form>
      <a class="link strong" href="#login">${esc(t('link_login'))}</a>`);
    const f = view.querySelector('#f');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = f.name.value.trim(), email = f.email.value.trim().toLowerCase();
      const p1 = f.password.value, p2 = f.password2.value;
      if (!name || !email || !p1 || !p2) return showError(f, t('err_required'));
      if (!EMAIL_RE.test(email)) return showError(f, t('err_email'));
      if (p1.length < 8) return showError(f, t('err_password_short'));
      if (p1 !== p2) return showError(f, t('err_password_match'));
      if (!f.agree.checked) return showError(f, t('err_agree'));
      await withBusy(f.querySelector('[type=submit]'), async () => {
        const { data, error } = await sb.auth.signUp({
          email, password: p1,
          options: { data: { display_name: name, language: getLang() }, emailRedirectTo: BASE_URL },
        });
        if (error) return showError(f, errText(error));
        // Supabase не раскрывает, что адрес занят: у существующего пользователя identities пустой
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          return showError(f, t('err_exists'));
        }
        if (data.session) return; // подтверждение почты выключено → сразу вход
        pendingEmail = email;
        go('check');
      });
    });
  },

  check() {
    const email = pendingEmail;
    if (!email) return go('login');
    view.innerHTML = shell(t('check_email_title'), `
      <div class="mail-art" aria-hidden="true">✉</div>
      <p>${esc(t('check_email_text', { email }))}</p>
      <p class="muted">${esc(t('check_email_spam'))}</p>
      <form id="f"><button class="btn ghost" type="button" id="resend">${esc(t('btn_resend'))}</button></form>`, { back: true });
    const f = view.querySelector('#f');
    f.querySelector('#resend').onclick = () => resend(email, f);
  },

  forgot() {
    view.innerHTML = shell(t('forgot_title'), `
      <form id="f" novalidate>
        ${field('email', t('email'), 'email', 'autocomplete="email" inputmode="email" required')}
        <button class="btn" type="submit">${esc(t('btn_send_link'))}</button>
      </form>`, { back: true });
    const f = view.querySelector('#f');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const email = f.email.value.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) return showError(f, t('err_email'));
      await withBusy(f.querySelector('[type=submit]'), async () => {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: BASE_URL });
        if (error) return showError(f, errText(error));
        flash = { type: 'ok', text: t('reset_sent') };
        screens.forgot();
      });
    });
  },

  reset() {
    view.innerHTML = shell(t('reset_title'), `
      <form id="f" novalidate>
        ${field('password', t('password_new'), 'password', 'autocomplete="new-password" minlength="8" required')}
        <small class="hint">${esc(t('hint_password'))}</small>
        ${field('password2', t('password_repeat'), 'password', 'autocomplete="new-password" required')}
        <button class="btn" type="submit">${esc(t('btn_save_password'))}</button>
      </form>`);
    const f = view.querySelector('#f');
    f.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const p1 = f.password.value, p2 = f.password2.value;
      if (p1.length < 8) return showError(f, t('err_password_short'));
      if (p1 !== p2) return showError(f, t('err_password_match'));
      await withBusy(f.querySelector('[type=submit]'), async () => {
        const { error } = await sb.auth.updateUser({ password: p1 });
        if (error) return showError(f, errText(error));
        recoveryMode = false;
        flash = { type: 'ok', text: t('password_saved') };
        go('home');
      });
    });
  },

  async home() {
    const { data: { user } } = await sb.auth.getUser();
    if (!user) return go('login');
    const [{ data: acc, error: e1 }, { data: prof }] = await Promise.all([
      sb.from('users').select('email, role, is_blocked, language, created_at').eq('id', user.id).maybeSingle(),
      sb.from('profiles').select('display_name').eq('id', user.id).maybeSingle(),
    ]);
    if (acc?.is_blocked) {
      await sb.auth.signOut();
      flash = { type: 'err', text: t('err_blocked') };
      return go('login');
    }
    if (acc?.language && acc.language !== getLang() && !sessionStorage.getItem('mogu_lang_synced')) {
      setLang(acc.language); sessionStorage.setItem('mogu_lang_synced', '1'); renderChrome();
    }
    const name = prof?.display_name || user.email.split('@')[0];
    const msg = flash ? `<div class="flash ${flash.type}" role="status">${esc(flash.text)}</div>` : ''; flash = null;
    view.innerHTML = `
      <section class="home">
        ${msg}
        <h1>${esc(t('welcome', { name }))}</h1>
        <p>${esc(t('home_text'))}</p>
        <div class="card">
          <div class="row"><span>${esc(t('email'))}</span><b>${esc(acc?.email || user.email)}</b></div>
          <div class="row"><span>${esc(t('language'))}</span>${langPicker()}</div>
          <div class="row"><span>${esc(t('account'))}</span><b>${esc(acc?.role || 'user')}</b></div>
        </div>
        ${e1 ? `<div class="flash err">${esc(errText(e1))}</div>` : `<div class="flash ok">${esc(t('status_ok'))}</div>`}
        <p class="muted">${esc(t('next_stage'))}</p>
        <button class="btn ghost" id="logout">${esc(t('btn_logout'))}</button>
      </section>`;
    view.querySelector('#logout').onclick = (ev) => withBusy(ev.currentTarget, () => sb.auth.signOut());
  },
};

async function resend(email, form) {
  const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: BASE_URL } });
  if (error) return showError(form, errText(error));
  let box = form.querySelector('.flash');
  if (!box) { box = document.createElement('div'); form.prepend(box); }
  box.className = 'flash ok'; box.textContent = t('sent_again');
}

// ---------- Навигация ----------
const PUBLIC = new Set(['login', 'register', 'forgot', 'check']);
function go(route) {
  if (location.hash !== '#' + route) history.replaceState(null, '', '#' + route);
  render(route);
}
async function render(route) {
  currentRoute = route;
  const { data: { session } } = await sb.auth.getSession();
  if (recoveryMode && session) route = 'reset';
  else if (session && (PUBLIC.has(route) || !screens[route])) route = 'home';
  else if (!session && !PUBLIC.has(route)) route = 'login';
  if ('#' + route !== location.hash) history.replaceState(null, '', '#' + route);
  currentRoute = route;
  await screens[route]();
  view.querySelector('input')?.focus({ preventScroll: true });
}

function renderChrome() {
  document.title = 'МОГУ';
}

// Переключатель языка (работает на любом экране)
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-lang]');
  if (!b) return;
  setLang(b.dataset.lang);
  try { sessionStorage.setItem('mogu_lang_synced', '1'); } catch {}
  const { data: { session } } = await sb.auth.getSession();
  if (session) await sb.rpc('set_my_language', { p_lang: b.dataset.lang });
  // перерисовать экран, сохранив введённое
  const saved = [...view.querySelectorAll('input')].map((i) => [i.id, i.type === 'checkbox' ? i.checked : i.value]);
  await render(currentRoute);
  for (const [id, v] of saved) { const i = view.querySelector('#' + id); if (i) i.type === 'checkbox' ? (i.checked = v) : (i.value = v); }
});

window.addEventListener('hashchange', () => {
  const r = location.hash.slice(1);
  if (r && !r.includes('=') && r !== currentRoute) render(r);
});

sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') { recoveryMode = true; setTimeout(() => go('reset')); }
  else if (event === 'SIGNED_IN' && currentRoute && PUBLIC.has(currentRoute)) setTimeout(() => go('home'));
  else if (event === 'SIGNED_OUT') { recoveryMode = false; try { sessionStorage.removeItem('mogu_lang_synced'); } catch {} setTimeout(() => { if (currentRoute !== 'login') go('login'); }); }
});

// ---------- Старт ----------
(async () => {
  renderChrome();
  await sb.auth.getSession(); // дождаться разбора ссылки из письма
  if (linkError) flash = { type: 'err', text: t('err_link') };
  const start = location.hash.slice(1);
  render(start && !start.includes('=') ? start : 'home');
})();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
