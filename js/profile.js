// Этап 3: профили — мой профиль, редактирование, публичная страница, удаление аккаунта.
import { sb, view, esc, t, getLang, setLang, state, errText, langPicker, takeFlash, showError, showMsg,
         withBusy, routes, go, topbar, getCities, cityName, avatarHtml, fmtDate, bottomNav, getCategories,
         listingCard, LISTING_COLS, myId } from './core.js';
import { startChat } from './chat.js';
import { reportForm, contactsHtml, reviewForm, loadMyContacts, saveMyContacts } from './social.js';
import { checkImage, selfTest } from './moderation.js';

const LIMITS = { name: 60, bio: 1000, offering: 500, seeking: 500, skill: 40, skills: 30 };
const PROFILE_COLS = 'id, display_name, avatar_url, city_id, bio, skills, offering, seeking, rating_avg, rating_count, created_at';

async function me() {
  const { data: { user } } = await sb.auth.getUser();
  return user;
}

// Загрузка своего аккаунта + проверка блокировки + синхронизация языка
async function loadMine() {
  const user = await me();
  if (!user) { go('login'); return null; }
  const [acc, prof, cities] = await Promise.all([
    sb.from('users').select('email, role, is_blocked, language').eq('id', user.id).maybeSingle(),
    sb.from('profiles').select(PROFILE_COLS).eq('id', user.id).maybeSingle(),
    getCities().catch(() => []),
  ]);
  if (acc.error || prof.error) throw acc.error || prof.error;
  if (acc.data?.is_blocked) {
    await sb.auth.signOut();
    state.flash = { type: 'err', text: t('err_blocked') };
    go('login'); return null;
  }
  if (acc.data?.language && acc.data.language !== getLang() && !sessionStorage.getItem('mogu_lang_synced')) {
    setLang(acc.data.language); sessionStorage.setItem('mogu_lang_synced', '1');
  }
  return { user, acc: acc.data, prof: prof.data, cities };
}

const textOr = (s, empty) => (s ? `<p class="pre">${esc(s)}</p>` : `<p class="muted">${esc(empty)}</p>`);
const chips = (arr) => (arr?.length ? `<ul class="chips">${arr.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : '');

function ratingLine(p) {
  if (!p.rating_count) return `<span class="muted">${esc(t('no_reviews_yet'))}</span>`;
  return `<span class="stars" aria-label="${esc(t('rating'))} ${p.rating_avg}">★ ${Number(p.rating_avg).toFixed(1)}</span> <span class="muted">· ${esc(t('reviews_n', { n: p.rating_count }))}</span>`;
}

function profileHead(p, cities, extra = '') {
  const city = cities.find((c) => c.id === p.city_id);
  return `
    <div class="phead">
      ${avatarHtml(p, 'xl')}
      <div class="pinfo">
        <h1>${esc(p.display_name)}</h1>
        ${city ? `<div class="pcity">📍 ${esc(cityName(city))}</div>` : ''}
        <div class="prating">${ratingLine(p)}</div>
        ${extra}
      </div>
    </div>`;
}

function profileBody(p, own) {
  const empty = (k) => (own ? t(k) : t('not_filled'));
  return `
    <section class="psec"><h2>${esc(t('about'))}</h2>${textOr(p.bio, empty('empty_bio'))}</section>
    <section class="psec"><h2>${esc(t('skills'))}</h2>${chips(p.skills) || `<p class="muted">${esc(empty('empty_skills'))}</p>`}</section>
    <div class="pgrid">
      <section class="psec offer"><h2>${esc(t('i_offer'))}</h2>${textOr(p.offering, empty('empty_offering'))}</section>
      <section class="psec seek"><h2>${esc(t('i_seek'))}</h2>${textOr(p.seeking, empty('empty_seeking'))}</section>
    </div>
    <p class="muted small">${esc(t('member_since', { date: fmtDate(p.created_at) }))}</p>`;
}

// ---------- Мой профиль ----------
routes.me = async () => {
  view.innerHTML = topbar(t('my_profile')) + `<div class="page"><p class="muted">${esc(t('loading'))}</p></div>` + bottomNav('me');
  let d;
  try { d = await loadMine(); } catch (e) { view.querySelector('.page').innerHTML = `<div class="flash err">${esc(errText(e))}</div>`; return; }
  if (!d) return;
  const { user, acc, prof, cities } = d;
  const missing = [!prof.avatar_url, !prof.city_id, !prof.bio, !prof.skills?.length, !prof.offering && !prof.seeking].filter(Boolean).length;
  const admin = acc.role === 'admin' || acc.role === 'moderator';
  const { count: myCount } = await sb.from('listings').select('id', { count: 'exact', head: true }).eq('user_id', user.id);
  view.innerHTML = topbar(t('my_profile')) + `
    <div class="page">
      ${takeFlash()}
      ${profileHead(prof, cities, admin ? `<span class="badge">${esc(acc.role)}</span>` : '')}
      ${missing ? `<div class="nudge"><b>${esc(t('fill_title'))}</b><span>${esc(t('fill_text', { n: 5 - missing }))}</span>
        <div class="meter" aria-hidden="true"><i style="width:${(5 - missing) * 20}%"></i></div></div>` : ''}
      <div class="actions">
        <a class="btn" href="#edit">${esc(t('edit_profile'))}</a>
        <a class="btn ghost" href="#u/${esc(user.id)}">${esc(t('how_others_see'))}</a>
      </div>
      <a class="rowlink" href="#my"><span>${esc(t('my_listings'))}</span><b>${myCount ?? 0}</b><i aria-hidden="true">›</i></a>
      <a class="rowlink" href="#my/fav"><span>${esc(t('favorites'))}</span><i aria-hidden="true">›</i></a>
      ${profileBody(prof, true)}
      <section class="card account">
        <h2>${esc(t('account'))}</h2>
        <div class="row"><span>${esc(t('email'))}</span><b>${esc(acc.email)}</b></div>
        <div class="row"><span>${esc(t('language'))}</span>${langPicker()}</div>
        <a class="rowlink" href="#terms"><span>${esc(t('terms_title'))}</span><i aria-hidden="true">›</i></a>
        ${admin ? `<a class="rowlink" href="#admin"><span>${esc(t('adm_open'))}</span><i aria-hidden="true">›</i></a>` : ''}
        ${admin ? `<button type="button" class="btn ghost" id="modtest">${esc(t('mod_test'))}</button><div id="modres"></div>` : ''}
        <button class="btn ghost" id="logout">${esc(t('btn_logout'))}</button>
        <button class="btn danger-link" id="del">${esc(t('delete_account'))}</button>
        <div id="delbox" hidden></div>
      </section>
    </div>` + bottomNav('me');
  view.querySelector('#logout').onclick = (ev) => withBusy(ev.currentTarget, () => sb.auth.signOut());
  view.querySelector('#del').onclick = () => showDeleteBox(user);
  const mt = view.querySelector('#modtest');
  if (mt) mt.onclick = () => withBusy(mt, async () => {
    const r = await selfTest();
    view.querySelector('#modres').innerHTML = `<div class="flash ${r.ok ? 'ok' : 'err'}">${esc(r.ok ? t('mod_ok', { ms: r.ms }) : t('mod_fail', { e: r.error || '?' }))}</div>`;
  });
};

function showDeleteBox(user) {
  const box = view.querySelector('#delbox');
  const word = t('delete_word');
  box.hidden = false;
  box.innerHTML = `
    <div class="danger-box">
      <p><b>${esc(t('delete_title'))}</b></p>
      <p>${esc(t('delete_text'))}</p>
      <label class="field"><span>${esc(t('delete_type', { word }))}</span><input id="delword" type="text" autocomplete="off"></label>
      <button class="btn danger" id="delgo" disabled>${esc(t('delete_confirm'))}</button>
      <button class="btn ghost" id="delcancel">${esc(t('cancel'))}</button>
    </div>`;
  const inp = box.querySelector('#delword'), goBtn = box.querySelector('#delgo');
  inp.oninput = () => { goBtn.disabled = inp.value.trim().toUpperCase() !== word; };
  inp.focus();
  box.querySelector('#delcancel').onclick = () => { box.hidden = true; box.innerHTML = ''; };
  goBtn.onclick = () => withBusy(goBtn, async () => {
    // 1) файлы пользователя в хранилище
    for (const bucket of ['avatars', 'listing-images']) {
      const paths = await listAllFiles(bucket, user.id);
      if (paths.length) await sb.storage.from(bucket).remove(paths);
    }
    // 2) аккаунт и все данные в базе
    const { error } = await sb.rpc('delete_my_account');
    if (error) return showError(box.querySelector('.danger-box'), errText(error));
    await sb.auth.signOut({ scope: 'local' });
    state.flash = { type: 'ok', text: t('deleted') };
    go('login');
  });
}

async function listAllFiles(bucket, prefix, depth = 0) {
  const out = [];
  const { data, error } = await sb.storage.from(bucket).list(prefix, { limit: 1000 });
  if (error || !data) return out;
  for (const f of data) {
    const path = `${prefix}/${f.name}`;
    if (f.id === null && depth < 2) out.push(...await listAllFiles(bucket, path, depth + 1)); // папка
    else if (f.id !== null) out.push(path);
  }
  return out;
}

// ---------- Редактирование ----------
routes.edit = async () => {
  view.innerHTML = topbar(t('editing'), { back: 'me' }) + `<div class="page"><p class="muted">${esc(t('loading'))}</p></div>`;
  let d;
  try { d = await loadMine(); } catch (e) { view.querySelector('.page').innerHTML = `<div class="flash err">${esc(errText(e))}</div>`; return; }
  if (!d) return;
  const { user, prof, cities } = d;
  const contacts = await loadMyContacts(user.id);
  let skills = [...(prof.skills || [])];
  let newPhoto = null;        // Blob после сжатия
  let removePhoto = false;

  const cityOpts = `<option value="">${esc(t('choose_city'))}</option>` +
    cities.map((c) => `<option value="${c.id}" ${c.id === prof.city_id ? 'selected' : ''}>${esc(cityName(c))}</option>`).join('');

  view.innerHTML = topbar(t('editing'), { back: 'me' }) + `
    <div class="page">
      <form id="f" novalidate>
        <div class="photo-edit">
          <div id="ava">${avatarHtml(prof, 'xl')}</div>
          <div class="photo-btns">
            <label class="btn ghost file-btn">${esc(t(prof.avatar_url ? 'change_photo' : 'add_photo'))}
              <input type="file" id="photo" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" hidden></label>
            <button type="button" class="link-btn" id="rmphoto" ${prof.avatar_url ? '' : 'hidden'}>${esc(t('remove_photo'))}</button>
          </div>
        </div>
        <label class="field"><span>${esc(t('name'))}</span>
          <input id="name" type="text" maxlength="${LIMITS.name}" value="${esc(prof.display_name)}" autocomplete="name" required></label>
        <label class="field"><span>${esc(t('city'))}</span><select id="city">${cityOpts}</select></label>
        ${area('bio', t('about'), prof.bio, LIMITS.bio, t('ph_bio'))}
        <div class="field">
          <span>${esc(t('skills'))} <small class="muted" id="skcount"></small></span>
          <div class="skills-box" id="skbox">
            <ul class="chips edit" id="sklist"></ul>
            <div class="skill-add">
              <input id="skin" type="text" maxlength="${LIMITS.skill}" placeholder="${esc(t('ph_skill'))}" enterkeyhint="done" autocomplete="off">
              <button type="button" class="btn small" id="skadd">${esc(t('add'))}</button>
            </div>
          </div>
          <small class="hint">${esc(t('hint_skills'))}</small>
        </div>
        ${area('offering', t('i_offer'), prof.offering, LIMITS.offering, t('ph_offering'))}
        ${area('seeking', t('i_seek'), prof.seeking, LIMITS.seeking, t('ph_seeking'))}
        <fieldset class="field contacts-edit"><legend>${esc(t('contacts'))} <small class="muted">${esc(t('optional'))}</small></legend>
          <p class="hint">${esc(t('contacts_hint'))}</p>
          <label class="field"><span>${esc(t('phone'))}</span><input id="c_phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+372 5xxx xxxx" value="${esc(contacts.phone || '')}"></label>
          <label class="field"><span>WhatsApp</span><input id="c_wa" type="tel" inputmode="tel" placeholder="+372 5xxx xxxx" value="${esc(contacts.whatsapp || '')}"></label>
          <label class="field"><span>Telegram</span><input id="c_tg" type="text" autocomplete="off" autocapitalize="off" placeholder="@username" value="${esc(contacts.telegram || '')}"></label>
        </fieldset>
        <button class="btn" type="submit">${esc(t('save'))}</button>
        <a class="btn ghost" href="#me">${esc(t('cancel'))}</a>
      </form>
    </div>`;

  const f = view.querySelector('#f');
  // счётчики символов
  f.querySelectorAll('textarea').forEach((ta) => {
    const c = f.querySelector(`#${ta.id}-count`);
    const upd = () => { c.textContent = `${ta.value.length}/${ta.maxLength}`; };
    ta.addEventListener('input', upd); upd();
  });
  // навыки
  const list = f.querySelector('#sklist'), inp = f.querySelector('#skin');
  const drawSkills = () => {
    list.innerHTML = skills.map((s, i) => `<li>${esc(s)}<button type="button" data-i="${i}" aria-label="${esc(t('remove'))} ${esc(s)}">×</button></li>`).join('');
    f.querySelector('#skcount').textContent = `${skills.length}/${LIMITS.skills}`;
    inp.disabled = skills.length >= LIMITS.skills;
  };
  const addSkill = () => {
    const parts = inp.value.split(/[,;\n]/).map((s) => s.trim().replace(/[.!?:]+$/, '').trim().slice(0, LIMITS.skill)).filter(Boolean);
    for (const s of parts) {
      if (skills.length >= LIMITS.skills) break;
      if (!skills.some((x) => x.toLowerCase() === s.toLowerCase())) skills.push(s);
    }
    inp.value = ''; drawSkills(); inp.focus();
  };
  list.addEventListener('click', (e) => { const b = e.target.closest('button[data-i]'); if (b) { skills.splice(+b.dataset.i, 1); drawSkills(); } });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addSkill(); } });
  f.querySelector('#skadd').onclick = addSkill;
  drawSkills();

  // фото
  const avaBox = f.querySelector('#ava'), rmBtn = f.querySelector('#rmphoto');
  f.querySelector('#photo').addEventListener('change', async (e) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    try {
      const candidate = await squareJpeg(file, 512);
      showMsg(f, t('photo_checking'), 'ok');
      const verdict = await checkImage(candidate);
      f.querySelector(':scope > .flash')?.remove();
      if (!verdict.ok) { showError(f, t('err_photo_nsfw')); return; }
      newPhoto = candidate;
      removePhoto = false;
      avaBox.innerHTML = `<img class="ava xl" src="${URL.createObjectURL(newPhoto)}" alt="">`;
      rmBtn.hidden = false;
    } catch { showError(f, t('err_photo_read')); }
  });
  rmBtn.onclick = () => {
    newPhoto = null; removePhoto = true; rmBtn.hidden = true;
    avaBox.innerHTML = avatarHtml({ display_name: f.name.value }, 'xl');
  };

  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (inp.value.trim()) addSkill();
    const name = f.name.value.trim();
    if (!name) return showError(f, t('err_name'));
    await withBusy(f.querySelector('[type=submit]'), async () => {
      let avatar_url = prof.avatar_url;
      const oldPath = storagePath(prof.avatar_url);
      if (newPhoto) {
        const path = `${user.id}/avatar-${Date.now()}.jpg`;
        const up = await sb.storage.from('avatars').upload(path, newPhoto, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: false });
        if (up.error) return showError(f, errText(up.error));
        avatar_url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
      } else if (removePhoto) avatar_url = null;

      const { error } = await sb.from('profiles').update({
        display_name: name,
        city_id: f.city.value ? Number(f.city.value) : null,
        bio: f.bio.value.trim(),
        skills,
        offering: f.offering.value.trim(),
        seeking: f.seeking.value.trim(),
        avatar_url,
      }).eq('id', user.id);
      if (error) return showError(f, errText(error));
      const cErr = await saveMyContacts(user.id, { phone: f.c_phone.value, whatsapp: f.c_wa.value, telegram: f.c_tg.value });
      if (cErr) return showError(f, errText(cErr));
      if (oldPath && avatar_url !== prof.avatar_url) await sb.storage.from('avatars').remove([oldPath]);
      state.flash = { type: 'ok', text: t('saved') };
      go('me');
    });
  });
};

function area(id, label, value, max, ph) {
  return `<label class="field"><span>${esc(label)} <small class="muted" id="${id}-count"></small></span>
    <textarea id="${id}" maxlength="${max}" rows="${max > 600 ? 5 : 3}" placeholder="${esc(ph)}">${esc(value || '')}</textarea></label>`;
}

function storagePath(url) {
  if (!url) return null;
  const i = url.indexOf('/object/public/avatars/');
  return i === -1 ? null : decodeURIComponent(url.slice(i + '/object/public/avatars/'.length).split('?')[0]);
}

// Сжатие фото на телефоне: квадрат по центру, 512×512, JPEG — ~50–90 КБ вместо 3–8 МБ
export async function squareJpeg(file, size) {
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(file);
    bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; });
  }
  const w = bmp.width, h = bmp.height, s = Math.min(w, h);
  const c = document.createElement('canvas'); c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, size, size);
  ctx.drawImage(bmp, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('toBlob'))), 'image/jpeg', 0.85));
}

// ---------- Публичный профиль ----------
routes.u = async (id) => {
  view.innerHTML = topbar(t('profile'), { back: 'home' }) + `<div class="page"><p class="muted">${esc(t('loading'))}</p></div>` + bottomNav('');
  const page = view.querySelector('.page');
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) { page.innerHTML = `<div class="flash err">${esc(t('profile_not_found'))}</div>`; return; }
  const [p, rv, cities, user, ls, cats] = await Promise.all([
    sb.from('profiles').select(PROFILE_COLS).eq('id', id).maybeSingle(),
    sb.from('reviews').select('rating, body, created_at, author_id, author:profiles!reviews_author_id_fkey(id, display_name, avatar_url)')
      .eq('target_id', id).order('created_at', { ascending: false }).limit(20),
    getCities().catch(() => []),
    me(),
    sb.from('listings').select(LISTING_COLS).eq('user_id', id).eq('status', 'active').order('created_at', { ascending: false }).limit(30),
    getCategories().catch(() => []),
  ]);
  if (p.error) { page.innerHTML = `<div class="flash err">${esc(errText(p.error))}</div>`; return; }
  if (!p.data) { page.innerHTML = `<div class="flash err">${esc(t('profile_not_found'))}</div>`; return; }
  const own = user?.id === id;
  const reviews = rv.data || [];
  const myReview = user ? reviews.find((r) => r.author?.id === user.id) : null;
  page.innerHTML = `
    ${takeFlash()}
    ${own ? `<div class="flash ok">${esc(t('preview_note'))}</div>` : ''}
    ${profileHead(p.data, cities)}
    ${!own && user ? `<button class="btn" id="write">${esc(t('write'))}</button>` : ''}
    ${!user ? `<a class="btn" href="#login">${esc(t('login_to_write'))}</a>` : ''}
    <div id="contacts"></div>
    ${profileBody(p.data, false)}
    <section class="psec"><h2>${esc(t('listings_of', { n: (ls.data || []).length }))}</h2>
      ${(ls.data || []).length ? `<div class="lgrid">${ls.data.map((l) => listingCard(l, cats, cities)).join('')}</div>` : `<p class="muted">${esc(t('no_listings'))}</p>`}
    </section>
    <section class="psec"><h2>${esc(t('reviews'))}</h2>
      ${reviews.length ? `<ul class="reviews">${reviews.map((r) => `
        <li><div class="rhead">${avatarHtml(r.author, 'sm')}<b>${esc(r.author?.display_name || '—')}</b><span class="stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span></div>
        ${r.body ? `<p class="pre">${esc(r.body)}</p>` : ''}</li>`).join('')}</ul>`
      : `<p class="muted">${esc(t('no_reviews_yet'))}</p>`}
      ${!own && user ? `<button type="button" class="btn ghost" id="revbtn">${esc(t(myReview ? 'review_edit' : 'review_leave'))}</button><div id="revbox"></div>` : ''}
    </section>
    ${!own && user ? `<button type="button" class="link-btn report-link" id="rep">${esc(t('report_user'))}</button><div id="repbox"></div>` : ''}`;
  const q = (x) => page.querySelector(x);
  if (q('#write')) q('#write').onclick = () => startChat(id, null, q('#write'));
  contactsHtml(id).then((h) => { const c = q('#contacts'); if (c) c.innerHTML = h; });
  if (q('#rep')) q('#rep').onclick = () => reportForm(q('#repbox'), { target_user_id: id });
  if (q('#revbtn')) q('#revbtn').onclick = () => reviewForm(q('#revbox'), id, myReview, () => {
    state.flash = { type: 'ok', text: t('review_saved') }; routes.u(id);
  });
};
