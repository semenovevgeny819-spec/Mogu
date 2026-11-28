// Этап 6: сообщения — список диалогов, чат в реальном времени, значок непрочитанных.
import { sb, view, esc, t, getLang, state, errText, routes, go, topbar, bottomNav, avatarHtml, myId,
         showMsg, setUnread } from './core.js';
import { reportForm } from './social.js';

const fmtTime = (iso) => {
  const d = new Date(iso), now = new Date();
  const loc = getLang() === 'et' ? 'et-EE' : 'ru-RU';
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
};

// Открыть (или создать) диалог с человеком; listingId — о каком объявлении речь
export async function startChat(otherId, listingId = null, btn = null) {
  if (btn) btn.disabled = true;
  const { data, error } = await sb.rpc('start_conversation', { other_user: otherId, p_listing: listingId });
  if (btn) btn.disabled = false;
  if (error) { showMsg(view.querySelector('.page'), errText(error)); return; }
  go('chat/' + data, true);
}

// Счётчик непрочитанных во всём приложении
export async function refreshUnread() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return setUnread(0);
  const { data, error } = await sb.rpc('my_unread_count');
  if (!error) setUnread(data || 0);
}
let inbox = null;
export function watchInbox() {
  if (inbox) return;
  inbox = sb.channel('inbox')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => {
      refreshUnread();
      document.dispatchEvent(new CustomEvent('mogu:message', { detail: p.new }));
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, () => refreshUnread())
    .subscribe();
  refreshUnread();
}
export function stopInbox() { if (inbox) { sb.removeChannel(inbox); inbox = null; } setUnread(0); }

// ---------- Список диалогов ----------
routes.chats = async () => {
  view.innerHTML = topbar(t('nav_chats')) + `<div class="page"><div id="list"><p class="muted">${esc(t('loading'))}</p></div></div>` + bottomNav('chats');
  const list = view.querySelector('#list');
  const uid = await myId();
  async function load() {
    const { data, error } = await sb.rpc('my_conversations');
    if (!list.isConnected) return;
    if (error) { list.innerHTML = `<div class="flash err">${esc(errText(error))}</div>`; return; }
    if (!data.length) {
      list.innerHTML = `<div class="empty"><p>${esc(t('no_chats'))}</p><a class="btn" href="#find">${esc(t('nav_find'))}</a></div>`;
      return;
    }
    list.innerHTML = `<ul class="chatlist">${data.map((c) => `
      <li><a href="#chat/${esc(c.id)}" class="${c.unread ? 'unread' : ''}">
        ${avatarHtml({ display_name: c.other_name, avatar_url: c.other_avatar }, 'md')}
        <div class="cl-body">
          <div class="cl-top"><b>${esc(c.other_name)}</b><time>${esc(fmtTime(c.last_message_at))}</time></div>
          ${c.listing_title ? `<div class="cl-about">${esc(c.listing_title)}</div>` : ''}
          <div class="cl-last">${c.last_sender_id === uid ? `<span class="muted">${esc(t('you'))}: </span>` : ''}${esc(c.last_message_preview || '')}</div>
        </div>
        ${c.unread ? `<span class="cl-n">${c.unread}</span>` : ''}
      </a></li>`).join('')}</ul>`;
  }
  const onMsg = () => load();
  document.addEventListener('mogu:message', onMsg);
  state.cleanup.push(() => document.removeEventListener('mogu:message', onMsg));
  await load();
};

// ---------- Переписка ----------
routes.chat = async (id) => {
  view.innerHTML = topbar(t('chat'), { back: 'chats' }) + `<div class="page"><p class="muted">${esc(t('loading'))}</p></div>`;
  const uid = await myId();
  const page = view.querySelector('.page');
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) { page.innerHTML = `<div class="flash err">${esc(t('chat_not_found'))}</div>`; return; }
  const { data: conv, error } = await sb.from('conversations').select('id, user_a, user_b, listing_id, listing:listings(id, title)').eq('id', id).maybeSingle();
  if (error || !conv) { page.innerHTML = `<div class="flash err">${esc(error ? errText(error) : t('chat_not_found'))}</div>`; return; }
  const otherId = conv.user_a === uid ? conv.user_b : conv.user_a;
  const [{ data: other }, { data: msgs }] = await Promise.all([
    sb.from('profiles').select('id, display_name, avatar_url').eq('id', otherId).maybeSingle(),
    sb.from('messages').select('id, sender_id, body, created_at, read_at').eq('conversation_id', id).order('created_at', { ascending: false }).limit(200),
  ]);
  const name = other?.display_name || t('user_hidden');
  view.innerHTML = `
    <header class="bar chatbar">
      <a class="icon-btn" href="#chats" data-back aria-label="${esc(t('back'))}">←</a>
      <a class="chat-who" href="${other ? '#u/' + esc(otherId) : '#chats'}">${avatarHtml(other || { display_name: '?' }, 'sm')}<b>${esc(name)}</b></a>
      <button type="button" class="icon-btn" id="more" aria-label="${esc(t('more'))}" aria-expanded="false">⋯</button>
    </header>
    <div class="page chatpage">
      <div id="menu" class="chatmenu" hidden>
        <a class="btn ghost" href="${other ? '#u/' + esc(otherId) : '#chats'}">${esc(t('open_profile'))}</a>
        <button type="button" class="btn ghost" id="rep">${esc(t('report_user'))}</button>
        <div id="repbox"></div>
      </div>
      ${conv.listing ? `<a class="chat-about" href="#l/${esc(conv.listing.id)}">${esc(t('about_listing'))}: <b>${esc(conv.listing.title)}</b></a>` : ''}
      <p class="safety">${esc(t('chat_safety'))} <a href="#terms">${esc(t('terms_link'))}</a></p>
      <ol class="msgs" id="msgs" aria-live="polite"></ol>
      ${other ? '' : `<div class="flash err">${esc(t('user_unavailable'))}</div>`}
    </div>
    <form class="composer" id="f" ${other ? '' : 'hidden'}>
      <textarea id="body" rows="1" maxlength="4000" placeholder="${esc(t('message_ph'))}" aria-label="${esc(t('message_ph'))}"></textarea>
      <button class="send" type="submit" aria-label="${esc(t('send'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 20 4l-6 16-2.5-6.5z"/></svg></button>
    </form>`;
  document.body.classList.add('in-chat');
  state.cleanup.push(() => document.body.classList.remove('in-chat'));

  const list = view.querySelector('#msgs');
  const seen = new Set();
  let lastDay = '';
  function add(m, scroll = true) {
    if (seen.has(m.id)) return update(m);
    seen.add(m.id);
    const day = new Date(m.created_at).toDateString();
    if (day !== lastDay) {
      lastDay = day;
      list.insertAdjacentHTML('beforeend', `<li class="day">${esc(new Date(m.created_at).toLocaleDateString(getLang() === 'et' ? 'et-EE' : 'ru-RU', { day: 'numeric', month: 'long' }))}</li>`);
    }
    const mine = m.sender_id === uid;
    list.insertAdjacentHTML('beforeend', `<li class="msg ${mine ? 'me' : 'them'}" data-id="${esc(m.id)}">
      <p>${esc(m.body)}</p><span class="meta">${esc(fmtTime(m.created_at))}${mine ? `<i class="tick ${m.read_at ? 'read' : ''}" aria-label="${esc(t(m.read_at ? 'read' : 'sent'))}">${m.read_at ? '✓✓' : '✓'}</i>` : ''}</span></li>`);
    if (scroll) list.lastElementChild.scrollIntoView({ block: 'end' });
  }
  function update(m) {
    const el = list.querySelector(`[data-id="${CSS.escape(m.id)}"] .tick`);
    if (el && m.read_at) { el.classList.add('read'); el.textContent = '✓✓'; }
  }
  (msgs || []).slice().reverse().forEach((m) => add(m, false));
  if (!msgs?.length) list.innerHTML = `<li class="day">${esc(t('chat_first', { name }))}</li>`;
  requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));

  const markRead = async () => {
    if (document.visibilityState !== 'visible') return;
    await sb.rpc('mark_conversation_read', { p_conversation: id });
    refreshUnread();
  };
  markRead();

  // живые обновления этого диалога
  const ch = sb.channel('chat-' + id)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, (p) => {
      if (list.querySelector('.day') && !seen.size) list.innerHTML = '';
      add(p.new); if (p.new.sender_id !== uid) markRead();
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, (p) => update(p.new))
    .subscribe();
  // запасной вариант, если живое соединение недоступно: проверять раз в 15 секунд
  const poll = setInterval(async () => {
    if (!list.isConnected) return;
    const { data } = await sb.from('messages').select('id, sender_id, body, created_at, read_at').eq('conversation_id', id).order('created_at', { ascending: false }).limit(30);
    (data || []).slice().reverse().forEach((m) => { if (!seen.has(m.id)) { add(m); if (m.sender_id !== uid) markRead(); } else update(m); });
  }, 15000);
  const onVis = () => markRead();
  document.addEventListener('visibilitychange', onVis);
  state.cleanup.push(() => { sb.removeChannel(ch); clearInterval(poll); document.removeEventListener('visibilitychange', onVis); });

  // отправка
  const f = view.querySelector('#f'), ta = f.querySelector('#body');
  const grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 140) + 'px'; };
  ta.addEventListener('input', grow);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); f.requestSubmit(); } });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = ta.value.trim();
    if (!body) return;
    const btn = f.querySelector('.send'); btn.disabled = true;
    const { data, error } = await sb.from('messages').insert({ conversation_id: id, sender_id: uid, body }).select('id, sender_id, body, created_at, read_at').single();
    btn.disabled = false;
    if (error) { showMsg(view.querySelector('.page'), errText(error)); return; }
    if (!seen.size) list.innerHTML = '';
    ta.value = ''; grow(); add(data); ta.focus();
  });

  // меню: профиль, жалоба
  const menu = view.querySelector('#menu'), moreBtn = view.querySelector('#more');
  moreBtn.onclick = () => { menu.hidden = !menu.hidden; moreBtn.setAttribute('aria-expanded', !menu.hidden); };
  view.querySelector('#rep').onclick = () => reportForm(view.querySelector('#repbox'), { target_user_id: otherId });
};
