// Точка входа: подключает экраны, следит за входом/выходом и языком.
import { sb, view, state, t, setLang, PUBLIC, HOME, go, render, rerender } from './core.js';
import './auth.js';
import './profile.js';
import './listings.js';
import './search.js';
import './social.js';
import './admin.js';
import { watchInbox, stopInbox } from './chat.js';

// Переключатель языка — работает на любом экране, введённое не теряется
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-lang]');
  if (!b) return;
  setLang(b.dataset.lang);
  try { sessionStorage.setItem('mogu_lang_synced', '1'); } catch {}
  const { data: { session } } = await sb.auth.getSession();
  if (session) sb.rpc('set_my_language', { p_lang: b.dataset.lang }).then(() => {}); // запрос уходит только при .then/await
  const saved = [...view.querySelectorAll('input:not([type=file]), textarea, select')]
    .filter((i) => i.id).map((i) => [i.id, i.type === 'checkbox' ? i.checked : i.value]);
  await rerender();
  for (const [id, v] of saved) {
    const i = view.querySelector('#' + CSS.escape(id));
    if (!i) continue;
    if (i.type === 'checkbox') i.checked = v; else { i.value = v; i.dispatchEvent(new Event('input')); }
  }
});

// Гость нажал «Войти» на объявлении/профиле — после входа вернуть его туда же
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[href="#login"]');
  if (a && state.guest && state.route && !PUBLIC.has(state.route)) state.afterLogin = state.route + (state.param ? '/' + state.param : '');
});

// «Назад»: если пришли из приложения — вернуться туда же, иначе по ссылке
let inAppSteps = 0;
document.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[data-back]');
  if (a && inAppSteps > 0) { ev.preventDefault(); inAppSteps -= 2; history.back(); }
});

window.addEventListener('hashchange', () => {
  if (document.querySelector('.viewer')) return;
  inAppSteps++;
  const r = location.hash.slice(1);
  const cur = state.route + (state.param ? '/' + state.param : '');
  if (r && !r.includes('=') && r !== cur) render(r);
});

sb.auth.onAuthStateChange((event) => {
  if (event === 'PASSWORD_RECOVERY') { state.recoveryMode = true; setTimeout(() => go('reset')); }
  else if (event === 'SIGNED_IN') {
    watchInbox(); state.guest = false;
    if (state.route && PUBLIC.has(state.route)) setTimeout(() => { const to = state.afterLogin || HOME; state.afterLogin = null; go(to); });
  }
  else if (event === 'SIGNED_OUT') {
    state.recoveryMode = false; state.checkedUid = null; stopInbox();
    try { sessionStorage.removeItem('mogu_lang_synced'); } catch {}
    setTimeout(() => { if (state.route !== 'login') go(HOME); });
  }
});

(async () => {
  const { data: { session } } = await sb.auth.getSession(); // дождаться разбора ссылки из письма
  if (session) watchInbox();
  if (state.linkError) state.flash = { type: 'err', text: t('err_link') };
  const start = location.hash.slice(1);
  render(start && !start.includes('=') ? start : HOME);
})();

// Всплывающее уведомление о новом сообщении (если открыт не этот чат)
document.addEventListener('mogu:message', async (e) => {
  const m = e.detail;
  const { data: { session } } = await sb.auth.getSession();
  if (!session || m.sender_id === session.user.id) return;
  if (state.route === 'chat' && state.param === m.conversation_id) return;
  const el = document.createElement('a');
  el.className = 'toast'; el.href = '#chat/' + m.conversation_id; el.setAttribute('role', 'status');
  el.textContent = t('new_message') + ': ' + (m.body.length > 60 ? m.body.slice(0, 60) + '…' : m.body);
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 5000);
  try { navigator.vibrate?.(60); } catch {}
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
