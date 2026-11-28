// Этап 4: объявления — лента, создание/редактирование с фото, страница объявления, мои, избранное.
import { sb, view, esc, t, getLang, state, errText, takeFlash, showError, showMsg, withBusy, routes, go,
         topbar, bottomNav, getCities, cityName, getCategories, catName, avatarHtml, imgUrl, priceText,
         timeAgo, listingCard, LISTING_COLS, sortImages, fitJpeg, myId, isPinned, isAdmin } from './core.js';
import { startChat } from './chat.js';
import { reportForm, contactsHtml } from './social.js';
import { checkImage } from './moderation.js';

const MAX_PHOTOS = 5;
const PAGE = 20;
const loadingHtml = () => `<div class="page"><p class="muted">${esc(t('loading'))}</p></div>`;
const errorHtml = (e) => `<div class="page"><div class="flash err">${esc(errText(e))}</div></div>`;

// ---------- Главная: свежие объявления ----------
routes.home = async () => {
  const type = sessionStorage.getItem('mogu_feed_type') || 'all';
  let offset = 0;
  view.innerHTML = topbar('') + `
    <div class="page">
      ${takeFlash()}
      <div class="hero">
        <a class="hero-card offer" href="#new/offer"><b>${esc(t('cta_offer'))}</b><span>${esc(t('cta_offer_sub'))}</span></a>
        <a class="hero-card request" href="#new/request"><b>${esc(t('cta_request'))}</b><span>${esc(t('cta_request_sub'))}</span></a>
      </div>
      <div class="cats scroll" id="cats" aria-label="${esc(t('categories'))}"></div>
      <div class="feed-head"><h1>${esc(t('fresh'))}</h1></div>
      <div class="seg three" role="group" aria-label="${esc(t('feed_filter'))}">
        ${['all', 'offer', 'request'].map((k) => `<button type="button" data-type="${k}" aria-pressed="${k === type}">${esc(t('feed_' + k))}</button>`).join('')}
      </div>
      <div id="feed" class="lgrid"></div>
      <button class="btn ghost" id="more" hidden>${esc(t('show_more'))}</button>
    </div>` + bottomNav('home');
  const feed = view.querySelector('#feed'), more = view.querySelector('#more');
  let cats, cities;
  try { [cats, cities] = await Promise.all([getCategories(), getCities()]); }
  catch (e) { feed.outerHTML = `<div class="flash err">${esc(errText(e))}</div>`; return; }
  view.querySelector('#cats').innerHTML = cats.map((c) => `<a href="#find/${c.id}"><span aria-hidden="true">${esc(c.icon)}</span>${esc(catName(c))}</a>`).join('');

  async function load(reset) {
    if (reset) { offset = 0; feed.innerHTML = `<p class="muted">${esc(t('loading'))}</p>`; }
    const cur = sessionStorage.getItem('mogu_feed_type') || 'all';
    const { data, error } = await sb.rpc('search_listings', { p_type: cur === 'all' ? null : cur, p_sort: 'new', p_limit: PAGE, p_offset: offset }).select(LISTING_COLS);
    if (reset) feed.innerHTML = '';
    if (error) { feed.insertAdjacentHTML('beforeend', `<div class="flash err">${esc(errText(error))}</div>`); return; }
    if (!data.length && offset === 0) feed.innerHTML = `<div class="empty"><p>${esc(t('feed_empty'))}</p><a class="btn" href="#new/offer">${esc(t('cta_offer'))}</a></div>`;
    feed.insertAdjacentHTML('beforeend', data.map((l) => listingCard(l, cats, cities)).join(''));
    offset += data.length;
    more.hidden = data.length < PAGE;
  }
  view.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => {
    sessionStorage.setItem('mogu_feed_type', b.dataset.type);
    view.querySelectorAll('[data-type]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    load(true);
  }));
  more.onclick = () => withBusy(more, () => load(false));
  await load(true);
};

// ---------- Создание и редактирование ----------
routes.new = (type) => {
  if (type === 'offer' || type === 'request') return listingForm(type, null);
  view.innerHTML = topbar(t('nav_create')) + `
    <div class="page">
      <h1 class="choose-h">${esc(t('choose_what'))}</h1>
      <div class="choose">
        <a class="hero-card offer" href="#new/offer"><b>${esc(t('cta_offer'))}</b><span>${esc(t('cta_offer_sub'))}</span></a>
        <a class="hero-card request" href="#new/request"><b>${esc(t('cta_request'))}</b><span>${esc(t('cta_request_sub'))}</span></a>
      </div>
    </div>` + bottomNav('new');
};
routes.ledit = async (id) => {
  view.innerHTML = topbar(t('editing'), { back: 'l/' + id }) + loadingHtml();
  const uid = await myId();
  const { data, error } = await sb.from('listings').select(LISTING_COLS).eq('id', id).maybeSingle();
  if (error) { view.innerHTML = topbar(t('editing'), { back: 'home' }) + errorHtml(error); return; }
  if (!data || data.user_id !== uid) { view.innerHTML = topbar(t('editing'), { back: 'home' }) + `<div class="page"><div class="flash err">${esc(t('listing_not_found'))}</div></div>`; return; }
  return listingForm(data.type, sortImages(data));
};

async function listingForm(type, existing) {
  const isEdit = !!existing;
  const title = isEdit ? t('edit_listing') : t(type === 'offer' ? 'new_offer' : 'new_request');
  const navKey = isEdit ? '' : 'new';
  view.innerHTML = topbar(title, { back: isEdit ? 'l/' + existing.id : 'home' }) + loadingHtml() + (isEdit ? '' : bottomNav(navKey));
  const uid = await myId();
  let cats, cities, prof;
  try {
    [cats, cities, prof] = await Promise.all([getCategories(), getCities(),
      sb.from('profiles').select('city_id').eq('id', uid).maybeSingle().then((r) => r.data)]);
  } catch (e) { view.querySelector('.page').outerHTML = errorHtml(e); return; }

  const L = existing || { type, title: '', description: '', category_id: null, city_id: prof?.city_id || null,
    price_type: type === 'offer' ? 'fixed' : 'negotiable', price: null, exchange_ok: false, remote_ok: false, deadline: null, images: [] };
  let keptImages = [...(L.images || [])];   // уже загруженные
  const removedImages = [];
  let newPhotos = [];                       // [{blob, url}]
  const priceTypes = type === 'offer' ? ['fixed', 'from', 'negotiable', 'free'] : ['fixed', 'negotiable', 'free'];
  const today = new Date().toISOString().slice(0, 10);

  view.innerHTML = topbar(title, { back: isEdit ? 'l/' + existing.id : 'home' }) + `
    <div class="page">
      ${isEdit ? '' : `<p class="lead">${esc(t(type === 'offer' ? 'lead_offer' : 'lead_request'))}</p>`}
      <form id="f" novalidate>
        <label class="field"><span>${esc(t(type === 'offer' ? 'f_title_offer' : 'f_title_request'))}</span>
          <input id="title" type="text" maxlength="120" value="${esc(L.title)}" placeholder="${esc(t(type === 'offer' ? 'ph_title_offer' : 'ph_title_request'))}" required></label>
        <label class="field"><span>${esc(t('f_category'))}</span>
          <select id="cat" required><option value="">${esc(t('choose_category'))}</option>
          ${cats.map((c) => `<option value="${c.id}" ${c.id === L.category_id ? 'selected' : ''}>${esc(c.icon + '  ' + catName(c))}</option>`).join('')}</select></label>
        <label class="field"><span>${esc(t(type === 'offer' ? 'f_desc_offer' : 'f_desc_request'))} <small class="muted" id="desc-count"></small></span>
          <textarea id="desc" maxlength="5000" rows="6" placeholder="${esc(t(type === 'offer' ? 'ph_desc_offer' : 'ph_desc_request'))}">${esc(L.description)}</textarea></label>

        <fieldset class="field"><legend>${esc(t(type === 'offer' ? 'f_price' : 'f_budget'))}</legend>
          <div class="seg ${priceTypes.length === 4 ? 'two' : 'three'}" role="radiogroup">
            ${priceTypes.map((p) => `<button type="button" role="radio" data-pt="${p}" aria-checked="${p === L.price_type}" aria-pressed="${p === L.price_type}">${esc(t((type === 'offer' ? 'pt_' : 'bt_') + p))}</button>`).join('')}
          </div>
          <div class="price-in" id="pricebox"><input id="price" type="number" inputmode="decimal" min="0" max="99999999" step="0.01" value="${L.price ?? ''}" placeholder="0"><span>€</span></div>
        </fieldset>

        <label class="field"><span>${esc(t('city'))}</span>
          <select id="city"><option value="">${esc(t('choose_city'))}</option>
          ${cities.map((c) => `<option value="${c.id}" ${c.id === L.city_id ? 'selected' : ''}>${esc(cityName(c))}</option>`).join('')}</select></label>
        ${type === 'request' ? `<label class="field"><span>${esc(t('f_deadline'))} <small class="muted">${esc(t('optional'))}</small></span>
          <input id="deadline" type="date" min="${today}" value="${esc(L.deadline || '')}"></label>` : ''}
        <label class="check"><input type="checkbox" id="exchange" ${L.exchange_ok ? 'checked' : ''}> <span><b>${esc(t('f_exchange'))}</b><br><small class="muted">${esc(t(type === 'offer' ? 'f_exchange_hint_offer' : 'f_exchange_hint_request'))}</small></span></label>
        <label class="check"><input type="checkbox" id="remote" ${L.remote_ok ? 'checked' : ''}> <span>${esc(t('f_remote'))}</span></label>

        <div class="field"><span>${esc(t('f_photos'))} <small class="muted" id="phcount"></small></span>
          <div class="photos" id="photos"></div>
          <small class="hint">${esc(t('hint_photos'))}</small>
        </div>

        <button class="btn" type="submit">${esc(t(isEdit ? 'save' : 'publish'))}</button>
        <div class="progress" id="progress" hidden></div>
      </form>
    </div>` + (isEdit ? '' : bottomNav(navKey));

  const f = view.querySelector('#f');
  // счётчик описания
  const desc = f.querySelector('#desc'), dc = f.querySelector('#desc-count');
  const updDesc = () => { dc.textContent = `${desc.value.length}/5000`; };
  desc.addEventListener('input', updDesc); updDesc();
  // тип цены
  let priceType = L.price_type;
  const priceBox = f.querySelector('#pricebox');
  const updPrice = () => {
    f.querySelectorAll('[data-pt]').forEach((b) => { const on = b.dataset.pt === priceType; b.setAttribute('aria-checked', on); b.setAttribute('aria-pressed', on); });
    priceBox.hidden = !(priceType === 'fixed' || priceType === 'from');
  };
  f.querySelectorAll('[data-pt]').forEach((b) => b.addEventListener('click', () => { priceType = b.dataset.pt; updPrice(); if (!priceBox.hidden) f.price.focus(); }));
  updPrice();

  // фото
  const photosBox = f.querySelector('#photos');
  function drawPhotos() {
    const total = keptImages.length + newPhotos.length;
    photosBox.innerHTML =
      keptImages.map((im, i) => `<div class="ph"><img src="${esc(imgUrl(im.storage_path))}" alt="">${i === 0 ? `<span class="cover">${esc(t('cover'))}</span>` : ''}<button type="button" data-rk="${i}" aria-label="${esc(t('remove_photo'))}">×</button></div>`).join('') +
      newPhotos.map((p, i) => `<div class="ph"><img src="${p.url}" alt="">${keptImages.length === 0 && i === 0 ? `<span class="cover">${esc(t('cover'))}</span>` : ''}<button type="button" data-rn="${i}" aria-label="${esc(t('remove_photo'))}">×</button></div>`).join('') +
      (total < MAX_PHOTOS ? `<label class="ph add"><input type="file" id="pin" accept="image/jpeg,image/png,image/webp" multiple hidden><span aria-hidden="true">+</span><small>${esc(t('add_photo'))}</small></label>` : '');
    f.querySelector('#phcount').textContent = `${total}/${MAX_PHOTOS}`;
    const pin = photosBox.querySelector('#pin');
    if (pin) pin.addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])]; e.target.value = '';
      for (const file of files) {
        if (keptImages.length + newPhotos.length >= MAX_PHOTOS) { showError(f, t('err_too_many_photos')); break; }
        try {
          const blob = await fitJpeg(file, 1280);
          photosBox.classList.add('checking'); showMsg(f, t('photo_checking'), 'ok');
          const verdict = await checkImage(blob);
          photosBox.classList.remove('checking'); f.querySelector(':scope > .flash')?.remove();
          if (!verdict.ok) { showError(f, t('err_photo_nsfw')); continue; }
          const thumb = await fitJpeg(blob, 400, 0.74);
          newPhotos.push({ blob, thumb, url: URL.createObjectURL(blob) });
        } catch { photosBox.classList.remove('checking'); showError(f, t('err_photo_read')); }
      }
      drawPhotos();
    });
  }
  photosBox.addEventListener('click', (e) => {
    const k = e.target.closest('[data-rk]'), n = e.target.closest('[data-rn]');
    if (k) { removedImages.push(...keptImages.splice(+k.dataset.rk, 1)); drawPhotos(); }
    if (n) { newPhotos.splice(+n.dataset.rn, 1); drawPhotos(); }
  });
  drawPhotos();

  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const titleV = f.title.value.trim().replace(/\s+/g, ' ');
    const catV = Number(f.cat.value) || null;
    const priceV = f.price.value === '' ? null : Number(f.price.value);
    if (titleV.length < 3) return showError(f, t('err_title'));
    if (!catV) return showError(f, t('err_category'));
    if ((priceType === 'fixed' || priceType === 'from') && type === 'offer' && !(priceV > 0)) return showError(f, t('err_price'));
    if (priceV != null && (priceV < 0 || priceV > 99999999 || Number.isNaN(priceV))) return showError(f, t('err_price'));
    if (type === 'request' && priceType === 'fixed' && !(priceV > 0)) priceType = 'negotiable';
    const row = {
      title: titleV, description: f.desc.value.trim(), category_id: catV,
      city_id: f.city.value ? Number(f.city.value) : null,
      price_type: priceType, price: (priceType === 'fixed' || priceType === 'from') ? priceV : null,
      exchange_ok: f.exchange.checked, remote_ok: f.remote.checked,
      deadline: type === 'request' ? (f.deadline.value || null) : null,
    };
    const progress = f.querySelector('#progress');
    await withBusy(f.querySelector('[type=submit]'), async () => {
      const id = isEdit ? existing.id : crypto.randomUUID();
      if (isEdit) {
        const { error } = await sb.from('listings').update(row).eq('id', id);
        if (error) return showError(f, errText(error));
      } else {
        const { error } = await sb.from('listings').insert({ id, user_id: uid, type, ...row });
        if (error) return showError(f, errText(error));
      }
      // удалённые фото
      if (removedImages.length) {
        await sb.from('listing_images').delete().in('id', removedImages.map((x) => x.id));
        await sb.storage.from('listing-images').remove(removedImages.flatMap((x) => [x.storage_path, x.thumb_path].filter(Boolean)));
      }
      // перенумеровать оставшиеся
      for (let i = 0; i < keptImages.length; i++) {
        if (keptImages[i].sort_order !== i) await sb.from('listing_images').update({ sort_order: i }).eq('id', keptImages[i].id);
      }
      // новые фото
      let failed = 0;
      for (let i = 0; i < newPhotos.length; i++) {
        progress.hidden = false; progress.textContent = t('uploading', { i: i + 1, n: newPhotos.length });
        const stamp = `${uid}/${id}/${Date.now()}-${i}`;
        const path = stamp + '.jpg', thumbPath = stamp + '-t.jpg';
        const up = await sb.storage.from('listing-images').upload(path, newPhotos[i].blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
        if (up.error) { failed++; continue; }
        const upT = await sb.storage.from('listing-images').upload(thumbPath, newPhotos[i].thumb, { contentType: 'image/jpeg', cacheControl: '31536000' });
        const { error } = await sb.from('listing_images').insert({ listing_id: id, storage_path: path, thumb_path: upT.error ? null : thumbPath, sort_order: keptImages.length + i });
        if (error) { failed++; await sb.storage.from('listing-images').remove([path, thumbPath]); }
      }
      progress.hidden = true;
      state.flash = failed ? { type: 'err', text: t('photos_failed', { n: failed }) } : { type: 'ok', text: t(isEdit ? 'listing_saved' : 'listing_published') };
      go('l/' + id);
    });
  });
}

// ---------- Страница объявления ----------
routes.l = async (id) => {
  view.innerHTML = topbar('', { back: 'home' }) + loadingHtml();
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) { view.querySelector('.page').innerHTML = `<div class="flash err">${esc(t('listing_not_found'))}</div>`; return; }
  const uid = await myId();
  let cats, cities, l, fav = false;
  try {
    const [c1, c2, r] = await Promise.all([getCategories(), getCities(), sb.from('listings').select(LISTING_COLS).eq('id', id).maybeSingle()]);
    cats = c1; cities = c2;
    if (r.error) throw r.error;
    l = r.data;
  } catch (e) { view.innerHTML = topbar('', { back: 'home' }) + errorHtml(e); return; }
  if (!l) { view.innerHTML = topbar('', { back: 'home' }) + `<div class="page"><div class="flash err">${esc(t('listing_not_found'))}</div></div>` + bottomNav(''); return; }
  sortImages(l);
  const own = l.user_id === uid;
  if (!own && uid) {
    const { data } = await sb.from('favorites').select('listing_id').eq('user_id', uid).eq('listing_id', id).maybeSingle();
    fav = !!data;
    const seenKey = 'mogu_seen_' + id;
    if (!sessionStorage.getItem(seenKey)) { sessionStorage.setItem(seenKey, '1'); sb.rpc('increment_listing_views', { p_listing: id }).then(() => {}); }
  }
  const cat = cats.find((c) => c.id === l.category_id), city = cities.find((c) => c.id === l.city_id);
  const a = l.author || {};
  const facts = [
    [t('f_category'), cat ? `${cat.icon} ${catName(cat)}` : '—'],
    [t('city'), city ? cityName(city) : t('not_specified')],
    l.type === 'request' && l.deadline ? [t('f_deadline'), new Date(l.deadline).toLocaleDateString(getLang() === 'et' ? 'et-EE' : 'ru-RU')] : null,
    [t('f_exchange'), l.exchange_ok ? t('yes') : t('no')],
    l.remote_ok ? [t('f_remote'), t('yes')] : null,
  ].filter(Boolean);

  view.innerHTML = topbar(t(l.type === 'offer' ? 'type_offer' : 'type_request'), { back: 'home' }) + `
    <div class="page lpage">
      ${takeFlash()}
      ${l.images.length ? `<div class="gallery" tabindex="0" aria-label="${esc(t('f_photos'))}">${l.images.map((im, i) => `<figure><img src="${esc(imgUrl(im.storage_path))}" alt="" ${i ? 'loading="lazy"' : ''}></figure>`).join('')}</div>
        ${l.images.length > 1 ? `<div class="dots" aria-hidden="true">${l.images.map((_, i) => `<i class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}` : ''}
      <div class="lmeta">${isPinned(l) ? `<span class="pill pin">${esc(t('pinned'))}</span>` : ''}<span class="pill ${l.type}">${esc(t(l.type === 'offer' ? 'type_offer' : 'type_request'))}</span>
        ${l.status !== 'active' ? `<span class="pill st-${esc(l.status)}">${esc(t('status_' + l.status))}</span>` : ''}
        ${l.exchange_ok ? `<span class="pill ex">${esc(t('exchange_short'))}</span>` : ''}</div>
      <h1 class="ltitle-big">${esc(l.title)}</h1>
      <div class="lprice-big">${esc(l.type === 'request' && l.price_type === 'fixed' ? t('budget_n', { p: priceText(l) }) : priceText(l))}</div>
      ${l.status === 'blocked' && l.moderation_note ? `<div class="flash err">${esc(t('blocked_note', { note: l.moderation_note }))}</div>` : ''}
      ${!own && uid ? `<div class="cta-row"><button class="btn" id="write">${esc(t('write'))}</button>
        <button class="btn ghost fav ${fav ? 'on' : ''}" id="fav" aria-pressed="${fav}" aria-label="${esc(t(fav ? 'in_favorites' : 'to_favorites'))}">${fav ? '♥' : '♡'}</button></div>` : ''}
      ${!uid ? `<a class="btn" href="#login">${esc(t('login_to_write'))}</a>` : ''}
      ${own ? ownerPanel(l) : ''}
      ${isAdmin() && l.status === 'active' ? pinPanel(l) : ''}
      ${l.description ? `<section class="psec"><h2>${esc(t('description'))}</h2><p class="pre">${esc(l.description)}</p></section>` : ''}
      <dl class="facts">${facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <a class="author" href="#u/${esc(a.id)}">${avatarHtml(a, 'md')}<div><b>${esc(a.display_name || '—')}</b>
        <span class="muted">${a.rating_count ? `★ ${Number(a.rating_avg).toFixed(1)} · ${esc(t('reviews_n', { n: a.rating_count }))}` : esc(t('no_reviews_yet'))}</span></div><i aria-hidden="true">›</i></a>
      <div id="contacts"></div>
      ${!own ? `<p class="safety">${esc(t('listing_disclaimer'))} <a href="#terms">${esc(t('terms_link'))}</a></p>` : ''}
      ${!own && uid ? `<button type="button" class="link-btn report-link" id="rep">${esc(t('report_listing'))}</button><div id="repbox"></div>` : ''}
      <p class="muted small">${esc(t('published', { when: timeAgo(l.created_at) }))} · ${esc(t('views_n', { n: l.views_count }))}</p>
    </div>` + bottomNav('');

  // точки галереи + просмотр на весь экран
  const g = view.querySelector('.gallery'), dots = view.querySelectorAll('.dots i');
  if (g) g.addEventListener('click', (e) => {
    const fig = e.target.closest('figure'); if (!fig) return;
    openViewer(l.images.map((im) => imgUrl(im.storage_path)), [...g.children].indexOf(fig));
  });
  if (g && dots.length) g.addEventListener('scroll', () => {
    const i = Math.round(g.scrollLeft / g.clientWidth); dots.forEach((d, k) => d.classList.toggle('on', k === i));
  }, { passive: true });
  // написать, контакты, жалоба
  const writeBtn = view.querySelector('#write');
  if (writeBtn) writeBtn.onclick = () => startChat(l.user_id, l.id, writeBtn);
  contactsHtml(l.user_id).then((h) => { const c = view.querySelector('#contacts'); if (c) c.innerHTML = h; });
  const repBtn = view.querySelector('#rep');
  if (repBtn) repBtn.onclick = () => reportForm(view.querySelector('#repbox'), { listing_id: l.id, target_user_id: l.user_id });
  // избранное
  const favBtn = view.querySelector('#fav');
  if (favBtn) favBtn.onclick = async () => {
    favBtn.disabled = true;
    const on = favBtn.getAttribute('aria-pressed') === 'true';
    const { error } = on
      ? await sb.from('favorites').delete().eq('user_id', uid).eq('listing_id', id)
      : await sb.from('favorites').insert({ user_id: uid, listing_id: id });
    favBtn.disabled = false;
    if (error) return showMsg(view.querySelector('.page'), errText(error));
    favBtn.setAttribute('aria-pressed', !on); favBtn.classList.toggle('on', !on);
    favBtn.textContent = !on ? '♥' : '♡'; favBtn.setAttribute('aria-label', t(!on ? 'in_favorites' : 'to_favorites'));
    showMsg(view.querySelector('.page'), t(!on ? 'fav_added' : 'fav_removed'), 'ok');
  };
  if (own) bindOwner(l);
  view.querySelectorAll('[data-pin]').forEach((b) => b.addEventListener('click', () => withBusy(b, async () => {
    const days = b.dataset.pin;
    const until = days === 'off' ? null : new Date(Date.now() + Number(days) * 86400000).toISOString();
    const { error } = await sb.from('listings').update({ pinned_until: until }).eq('id', l.id);
    if (error) return showMsg(view.querySelector('.page'), errText(error));
    state.flash = { type: 'ok', text: t(until ? 'pin_done' : 'pin_removed') };
    await routes.l(l.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  })));
};

function pinPanel(l) {
  const fmt = (d) => new Date(d).toLocaleDateString(getLang() === 'et' ? 'et-EE' : 'ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  const pinned = isPinned(l);
  return `<div class="pinbox">
    <b>${esc(t('pin_title'))}</b>
    <p class="muted small">${esc(pinned ? (new Date(l.pinned_until).getFullYear() > 2100 ? t('pin_forever_now') : t('pin_until', { d: fmt(l.pinned_until) })) : t('pin_hint'))}</p>
    <div class="pin-row">
      <button class="btn ghost" data-pin="7">${esc(t('pin_7'))}</button>
      <button class="btn ghost" data-pin="30">${esc(t('pin_30'))}</button>
      <button class="btn ghost" data-pin="36500">${esc(t('pin_forever'))}</button>
      ${pinned ? `<button class="btn danger-link" data-pin="off">${esc(t('pin_off'))}</button>` : ''}
    </div></div>`;
}

// Просмотр фото на весь экран: листание, приближение двумя пальцами, закрыть — × / Esc / «Назад»
function openViewer(urls, start = 0) {
  const v = document.createElement('div');
  v.className = 'viewer'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-modal', 'true');
  v.innerHTML = `<div class="vtrack">${urls.map((u) => `<figure><img src="${esc(u)}" alt=""></figure>`).join('')}</div>
    <button type="button" class="vclose" aria-label="${esc(t('close'))}">×</button>
    ${urls.length > 1 ? `<div class="vcount" aria-live="polite">${start + 1} / ${urls.length}</div>` : ''}`;
  document.body.appendChild(v);
  document.body.style.overflow = 'hidden';
  const track = v.querySelector('.vtrack'), count = v.querySelector('.vcount');
  requestAnimationFrame(() => { track.scrollLeft = start * track.clientWidth; });
  track.addEventListener('scroll', () => {
    if (count) count.textContent = `${Math.round(track.scrollLeft / track.clientWidth) + 1} / ${urls.length}`;
  }, { passive: true });
  const close = () => {
    v.remove(); document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey); window.removeEventListener('popstate', onPop);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { history.back(); }
    if (e.key === 'ArrowRight') track.scrollBy({ left: track.clientWidth, behavior: 'smooth' });
    if (e.key === 'ArrowLeft') track.scrollBy({ left: -track.clientWidth, behavior: 'smooth' });
  };
  const onPop = () => close();
  history.pushState({ viewer: 1 }, '', location.href); // системная кнопка «Назад» закрывает просмотр
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onPop);
  v.querySelector('.vclose').onclick = () => history.back();
  v.querySelector('.vclose').focus();
}

function ownerPanel(l) {
  const canToggle = l.status === 'active' || l.status === 'hidden';
  return `<div class="owner">
    <div class="owner-row">
      ${l.status !== 'blocked' ? `<a class="btn" href="#ledit/${esc(l.id)}">${esc(t('edit'))}</a>` : ''}
      ${canToggle ? `<button class="btn ghost" id="toggle">${esc(t(l.status === 'active' ? 'hide' : 'show'))}</button>` : ''}
    </div>
    <div class="owner-row">
      ${l.status === 'active' || l.status === 'hidden' ? `<button class="btn ghost" id="close">${esc(t('close_listing'))}</button>` : ''}
      ${l.status === 'closed' ? `<button class="btn ghost" id="reopen">${esc(t('reopen'))}</button>` : ''}
      <button class="btn danger-link" id="ldel">${esc(t('delete'))}</button>
    </div>
    <p class="muted small">${esc(t('owner_hint_' + l.status))}</p>
    <div id="ldelbox" hidden></div>
  </div>`;
}

function bindOwner(l) {
  const setStatus = (btn, status, msg) => withBusy(btn, async () => {
    const { error } = await sb.from('listings').update({ status }).eq('id', l.id);
    if (error) return showMsg(view.querySelector('.page'), errText(error));
    state.flash = { type: 'ok', text: t(msg) };
    await routes.l(l.id);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  const q = (s) => view.querySelector(s);
  if (q('#toggle')) q('#toggle').onclick = (e) => setStatus(e.currentTarget, l.status === 'active' ? 'hidden' : 'active', l.status === 'active' ? 'msg_hidden' : 'msg_shown');
  if (q('#close')) q('#close').onclick = (e) => setStatus(e.currentTarget, 'closed', 'msg_closed');
  if (q('#reopen')) q('#reopen').onclick = (e) => setStatus(e.currentTarget, 'active', 'msg_shown');
  q('#ldel').onclick = () => {
    const box = q('#ldelbox'); box.hidden = false;
    box.innerHTML = `<div class="danger-box"><p><b>${esc(t('delete_listing_q'))}</b></p><p>${esc(t('delete_listing_text'))}</p>
      <button class="btn danger" id="ldelgo">${esc(t('delete'))}</button><button class="btn ghost" id="ldelno">${esc(t('cancel'))}</button></div>`;
    box.querySelector('#ldelno').onclick = () => { box.hidden = true; box.innerHTML = ''; };
    box.querySelector('#ldelgo').onclick = (e) => withBusy(e.currentTarget, async () => {
      const paths = (l.images || []).flatMap((x) => [x.storage_path, x.thumb_path].filter(Boolean));
      const { error } = await sb.from('listings').delete().eq('id', l.id);
      if (error) return showError(box.querySelector('.danger-box'), errText(error));
      if (paths.length) await sb.storage.from('listing-images').remove(paths);
      state.flash = { type: 'ok', text: t('msg_deleted') };
      go('my');
    });
  };
}

// ---------- Мои объявления и избранное ----------
routes.my = async (tab) => {
  tab = ['active', 'archive', 'fav'].includes(tab) ? tab : 'active';
  view.innerHTML = topbar(t('my_listings'), { back: 'me' }) + `
    <div class="page">
      ${takeFlash()}
      <div class="seg three" role="tablist">
        ${['active', 'archive', 'fav'].map((k) => `<a role="tab" href="#my/${k}" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}">${esc(t('my_' + k))}</a>`).join('')}
      </div>
      <div id="list" class="lgrid"><p class="muted">${esc(t('loading'))}</p></div>
    </div>` + bottomNav('me');
  const list = view.querySelector('#list');
  const uid = await myId();
  let cats, cities, rows;
  try {
    [cats, cities] = await Promise.all([getCategories(), getCities()]);
    if (tab === 'fav') {
      const { data, error } = await sb.from('favorites').select(`created_at, listing:listings(${LISTING_COLS})`).eq('user_id', uid).order('created_at', { ascending: false });
      if (error) throw error;
      rows = data.map((x) => x.listing).filter(Boolean);
    } else {
      let q = sb.from('listings').select(LISTING_COLS).eq('user_id', uid).order('created_at', { ascending: false });
      q = tab === 'active' ? q.eq('status', 'active') : q.in('status', ['hidden', 'closed', 'blocked']);
      const { data, error } = await q;
      if (error) throw error;
      rows = data;
    }
  } catch (e) { list.innerHTML = `<div class="flash err">${esc(errText(e))}</div>`; return; }
  list.innerHTML = rows.length ? rows.map((l) => listingCard(l, cats, cities)).join('')
    : `<div class="empty"><p>${esc(t('empty_' + tab))}</p>${tab === 'fav' ? `<a class="btn ghost" href="#home">${esc(t('nav_home'))}</a>` : `<a class="btn" href="#new/offer">${esc(t('cta_offer'))}</a>`}</div>`;
};
