// Админ-панель: жалобы, пользователи, объявления, категории, статистика.
// Доступ — только для роли admin и moderator. Серверные проверки — в schema.sql (is_admin, RLS, RPC).
import { sb, view, state, t, esc, routes, go, HOME, topbar, bottomNav, takeFlash, errText, withBusy, isAdmin, fmtDate, catName, getLang } from './core.js';

const TABS = ['reports', 'users', 'listings', 'categories', 'stats'];
const LISTING_FILTERS = ['all', 'active', 'hidden', 'blocked', 'closed'];
const STAT_KEYS = ['users_total', 'users_new_7d', 'users_blocked', 'listings_active', 'listings_offer', 'listings_request', 'listings_new_7d', 'messages_7d', 'conversations_total', 'reports_open'];

const flash = (type, text) => { state.flash = { type, text }; };

routes.admin = async (tab = 'reports') => {
  if (!isAdmin()) { flash('err', t('adm_forbidden')); go(HOME); return; }
  if (!TABS.includes(tab)) tab = 'reports';
  view.innerHTML = topbar(t('adm_title'), { back: 'me' }) + `
    <div class="page">
      ${takeFlash()}
      <ul class="chips adm-tabs" role="tablist">
        ${TABS.map((k) => `<li><a role="tab" class="adm-tab ${k === tab ? 'on' : ''}" aria-selected="${k === tab}" href="#admin/${k}">${esc(t('adm_tab_' + k))}</a></li>`).join('')}
      </ul>
      <div id="body"><p class="muted">${esc(t('loading'))}</p></div>
    </div>` + bottomNav('me');
  const body = view.querySelector('#body');
  try {
    if (tab === 'reports') await renderReports(body, tab);
    else if (tab === 'users') await renderUsers(body, tab);
    else if (tab === 'listings') await renderListings(body, tab, 'all');
    else if (tab === 'categories') await renderCategories(body, tab);
    else await renderStats(body);
  } catch (e) {
    body.innerHTML = `<div class="flash err">${esc(errText(e))}</div>`;
  }
};

// ---------- Жалобы ----------
const REASONS = ['spam', 'fraud', 'offensive', 'prohibited', 'fake', 'other'];
const isOpen = (s) => s === 'open' || s === 'in_review';

async function renderReports(body, tab) {
  const { data, error } = await sb.rpc('admin_list_reports', { p_status: null });
  if (error) throw error;
  const list = data || [];
  body.innerHTML = list.length
    ? list.map(reportCard).join('')
    : `<p class="muted">${esc(t('adm_no_reports'))}</p>`;
  body.querySelectorAll('[data-act]').forEach((b) => {
    b.onclick = () => withBusy(b, () => reportAction(b.dataset, tab));
  });
}

function reportCard(r) {
  const open = isOpen(r.status);
  return `<section class="card adm-item">
    <div class="row"><span>${esc(t('adm_reason'))}</span><b>${esc(t('reason_' + (REASONS.includes(r.reason) ? r.reason : 'other')))}</b></div>
    ${r.details ? `<div class="row"><span>${esc(t('adm_details'))}</span><b>${esc(r.details)}</b></div>` : ''}
    <div class="row"><span>${esc(t('adm_from'))}</span><b>${esc(r.reporter_name || '—')} · ${esc(fmtDate(r.created_at))}</b></div>
    ${r.target_user_id ? `<div class="row"><span>${esc(t('adm_user'))}</span><b><a href="#u/${esc(r.target_user_id)}">${esc(r.target_name || '—')}</a>${r.target_blocked ? ` <span class="pill st-blocked">${esc(t('status_blocked'))}</span>` : ''}</b></div>` : ''}
    ${r.listing_id ? `<div class="row"><span>${esc(t('adm_listing'))}</span><b><a href="#l/${esc(r.listing_id)}">${esc(r.listing_title || '—')}</a> <span class="pill st-${esc(r.listing_status)}">${esc(t('status_' + r.listing_status))}</span></b></div>` : ''}
    ${r.admin_note ? `<div class="row"><span>${esc(t('adm_note'))}</span><b>${esc(r.admin_note)}</b></div>` : ''}
    <div class="adm-actions">
      ${r.target_user_id && !r.target_blocked ? `<button type="button" class="btn ghost small" data-act="block" data-user="${esc(r.target_user_id)}" data-reason="${esc(r.reason)}">${esc(t('adm_block_user'))}</button>` : ''}
      ${r.listing_id && r.listing_status === 'active' ? `<button type="button" class="btn ghost small" data-act="hide" data-listing="${esc(r.listing_id)}">${esc(t('adm_hide_listing'))}</button>` : ''}
      ${open ? `<button type="button" class="btn small" data-act="resolved" data-id="${esc(r.id)}">${esc(t('adm_resolve'))}</button>
      <button type="button" class="btn ghost small" data-act="rejected" data-id="${esc(r.id)}">${esc(t('adm_reject'))}</button>` : ''}
    </div>
  </section>`;
}

async function reportAction(ds, tab) {
  let text;
  if (ds.act === 'block') {
    const { error } = await sb.rpc('admin_set_blocked', { p_user: ds.user, p_blocked: true, p_reason: ds.reason || null });
    if (error) throw error;
    text = t('adm_done_block');
  } else if (ds.act === 'hide') {
    const { error } = await sb.from('listings').update({ status: 'hidden' }).eq('id', ds.listing);
    if (error) throw error;
    text = t('adm_done_hide');
  } else {
    const { error } = await sb.rpc('admin_resolve_report', { p_id: ds.id, p_status: ds.act, p_note: null });
    if (error) throw error;
    text = ds.act === 'resolved' ? t('adm_done_resolve') : t('adm_done_reject');
  }
  flash('ok', text);
  await routes.admin(tab);
}

// ---------- Пользователи ----------
async function renderUsers(body, tab) {
  body.innerHTML = `
    <div class="field"><input id="uq" type="search" placeholder="${esc(t('adm_search_email'))}" autocomplete="off"></div>
    <div id="ulist"><p class="muted">${esc(t('loading'))}</p></div>`;
  const list = body.querySelector('#ulist');
  const load = async (q) => {
    let req = sb.from('users').select('id, email, role, is_blocked').order('created_at', { ascending: false }).limit(50);
    if (q) req = req.ilike('email', `%${q}%`);
    const { data, error } = await req;
    if (error) throw error;
    list.innerHTML = (data && data.length)
      ? data.map(userCard).join('')
      : `<p class="muted">${esc(t('adm_no_users'))}</p>`;
    list.querySelectorAll('[data-block],[data-unblock]').forEach((b) => {
      b.onclick = () => withBusy(b, () => userAction(b, tab));
    });
  };
  body.querySelector('#uq').oninput = (ev) => load(ev.target.value.trim()).catch((e) => {
    list.innerHTML = `<div class="flash err">${esc(errText(e))}</div>`;
  });
  await load('');
}

function userCard(u) {
  return `<section class="card adm-item">
    <div class="row"><span>${esc(t('adm_email'))}</span><b>${esc(u.email)}</b></div>
    <div class="row"><span>${esc(t('adm_role'))}</span><b>${esc(u.role)}${u.is_blocked ? ` <span class="pill st-blocked">${esc(t('status_blocked'))}</span>` : ''}</b></div>
    <div class="adm-actions">${u.is_blocked
      ? `<button type="button" class="btn ghost small" data-unblock="${esc(u.id)}">${esc(t('adm_unblock'))}</button>`
      : `<button type="button" class="btn danger-link small" data-block="${esc(u.id)}">${esc(t('adm_block'))}</button>`}
    </div>
  </section>`;
}

async function userAction(b, tab) {
  if (b.dataset.unblock) {
    const { error } = await sb.rpc('admin_set_blocked', { p_user: b.dataset.unblock, p_blocked: false, p_reason: null });
    if (error) throw error;
    flash('ok', t('adm_done_unblock'));
  } else {
    const reason = window.prompt(t('adm_reason_prompt'), '');
    if (reason === null) return;
    const { error } = await sb.rpc('admin_set_blocked', { p_user: b.dataset.block, p_blocked: true, p_reason: reason.trim() || null });
    if (error) {
      if (String(error.message || '').includes('cannot_block_self')) { flash('err', t('adm_self')); await routes.admin(tab); return; }
      throw error;
    }
    flash('ok', t('adm_done_block'));
  }
  await routes.admin(tab);
}

// ---------- Объявления ----------
async function renderListings(body, tab, filter) {
  body.innerHTML = `
    <ul class="chips adm-filter">
      ${LISTING_FILTERS.map((f) => `<li><a class="adm-tab ${f === filter ? 'on' : ''}" href="#admin/listings" data-filter="${f}">${esc(f === 'all' ? t('adm_all') : t('status_' + f))}</a></li>`).join('')}
    </ul>
    <div id="llist"><p class="muted">${esc(t('loading'))}</p></div>`;
  const list = body.querySelector('#llist');
  let req = sb.from('listings')
    .select('id, title, status, type, created_at, images:listing_images(storage_path, thumb_path), author:profiles!listings_user_id_fkey(display_name)')
    .order('created_at', { ascending: false }).limit(100);
  if (filter !== 'all') req = req.eq('status', filter);
  const { data, error } = await req;
  if (error) throw error;
  list.innerHTML = (data && data.length)
    ? data.map(listingCard).join('')
    : `<p class="muted">${esc(t('adm_no_listings'))}</p>`;
  body.querySelectorAll('[data-filter]').forEach((a) => {
    a.onclick = (ev) => { ev.preventDefault(); renderListings(body, tab, a.dataset.filter).catch((e) => { list.innerHTML = `<div class="flash err">${esc(errText(e))}</div>`; }); };
  });
  list.querySelectorAll('[data-set]').forEach((b) => {
    b.onclick = () => withBusy(b, () => listingAction(b, tab));
  });
}

function listingCard(l) {
  return `<section class="card adm-item">
    <div class="row"><span>${esc(t(l.type === 'offer' ? 'type_offer' : 'type_request'))} · ${esc(l.author?.display_name || '—')}</span><b><a href="#l/${esc(l.id)}">${esc(l.title)}</a> <span class="pill st-${esc(l.status)}">${esc(t('status_' + l.status))}</span></b></div>
    <div class="adm-actions">
      ${l.status !== 'active' ? `<button type="button" class="btn ghost small" data-set="active" data-id="${esc(l.id)}">${esc(t('adm_show'))}</button>` : ''}
      ${l.status === 'active' ? `<button type="button" class="btn ghost small" data-set="hidden" data-id="${esc(l.id)}">${esc(t('adm_hide'))}</button>` : ''}
      ${l.status !== 'blocked' ? `<button type="button" class="btn danger-link small" data-set="blocked" data-id="${esc(l.id)}">${esc(t('adm_block_listing'))}</button>` : ''}
      <button type="button" class="btn danger-link small" data-set="delete" data-id="${esc(l.id)}" data-images="${esc(JSON.stringify((l.images || []).flatMap((i) => [i.storage_path, i.thumb_path]).filter(Boolean)))}">${esc(t('adm_delete'))}</button>
    </div>
  </section>`;
}

async function listingAction(b, tab) {
  const { set, id } = b.dataset;
  if (set === 'delete') {
    if (!window.confirm(t('adm_delete_confirm'))) return;
    const paths = JSON.parse(b.dataset.images || '[]');
    if (paths.length) await sb.storage.from('listing-images').remove(paths);
    const { error } = await sb.from('listings').delete().eq('id', id);
    if (error) throw error;
    flash('ok', t('adm_done_deleted'));
  } else {
    const { error } = await sb.from('listings').update({ status: set }).eq('id', id);
    if (error) throw error;
    flash('ok', set === 'active' ? t('adm_done_show') : set === 'hidden' ? t('adm_done_hide') : t('adm_done_listing_blocked'));
  }
  await routes.admin(tab);
}

// ---------- Категории ----------
async function renderCategories(body, tab) {
  const { data, error } = await sb.from('categories').select('id, slug, name_ru, name_et, icon, sort_order, is_active').order('sort_order');
  if (error) throw error;
  body.innerHTML = (data || []).map(categoryCard).join('') + `
    <section class="card adm-item" id="cat-new">
      <h2>${esc(t('adm_cat_new'))}</h2>
      ${categoryFields({})}
      <div class="adm-actions"><button type="button" class="btn small" id="cat-add">${esc(t('adm_cat_add'))}</button></div>
    </section>`;
  body.querySelectorAll('[data-cat-save]').forEach((b) => {
    b.onclick = () => withBusy(b, () => categorySave(body, b.dataset.catSave, tab));
  });
  body.querySelector('#cat-add').onclick = (ev) => withBusy(ev.currentTarget, () => categorySave(body, 'new', tab));
}

function categoryCard(c) {
  return `<section class="card adm-item">${categoryFields(c)}
    <div class="adm-actions"><button type="button" class="btn small" data-cat-save="${esc(c.id)}">${esc(t('adm_cat_save'))}</button></div>
  </section>`;
}

function categoryFields(c) {
  return `
    <div class="field"><span>${esc(t('adm_cat_slug'))}</span><input data-f="slug" value="${esc(c.slug || '')}" ${c.slug ? 'readonly' : ''} autocomplete="off"></div>
    <div class="field"><span>${esc(t('adm_cat_name_ru'))}</span><input data-f="name_ru" value="${esc(c.name_ru || '')}" autocomplete="off"></div>
    <div class="field"><span>${esc(t('adm_cat_name_et'))}</span><input data-f="name_et" value="${esc(c.name_et || '')}" autocomplete="off"></div>
    <div class="field"><span>${esc(t('adm_cat_icon'))}</span><input data-f="icon" value="${esc(c.icon || '•')}" autocomplete="off"></div>
    <div class="field"><span>${esc(t('adm_cat_sort'))}</span><input data-f="sort_order" type="number" value="${esc(c.sort_order ?? 100)}"></div>
    <label class="check"><input data-f="is_active" type="checkbox" ${c.is_active === false ? '' : 'checked'}> ${esc(t('adm_cat_active'))}</label>`;
}

async function categorySave(body, key, tab) {
  const root = key === 'new' ? body.querySelector('#cat-new') : body.querySelector(`[data-cat-save="${CSS.escape(key)}"]`).closest('section');
  const v = {};
  root.querySelectorAll('[data-f]').forEach((i) => { v[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value.trim(); });
  if (!v.slug || !v.name_ru || !v.name_et) { flash('err', t('adm_cat_need_names')); await routes.admin(tab); return; }
  const row = { slug: v.slug, name_ru: v.name_ru, name_et: v.name_et, icon: v.icon || '•', sort_order: Number(v.sort_order) || 100, is_active: v.is_active };
  if (key === 'new') {
    const { error } = await sb.from('categories').insert(row);
    if (error) throw error;
    flash('ok', t('adm_cat_added'));
  } else {
    const { error } = await sb.from('categories').update(row).eq('id', key);
    if (error) throw error;
    flash('ok', t('adm_cat_saved'));
  }
  await routes.admin(tab);
}

// ---------- Статистика ----------
async function renderStats(body) {
  const { data, error } = await sb.rpc('admin_stats');
  if (error) throw error;
  const s = data || {};
  const lang = getLang();
  body.innerHTML = `
    <section class="card adm-item">
      ${STAT_KEYS.map((k) => `<div class="row"><span>${esc(t('adm_stat_' + k))}</span><b>${esc(s[k] ?? 0)}</b></div>`).join('')}
    </section>
    <section class="card adm-item">
      <h2>${esc(t('adm_by_category'))}</h2>
      ${(s.by_category || []).map((c) => `<div class="row"><span>${esc(catName({ name_ru: c.name_ru, name_et: c.name_et }))}</span><b>${esc(c.cnt)}</b></div>`).join('') || `<p class="muted">—</p>`}
    </section>
    <section class="card adm-item">
      <h2>${esc(t('adm_by_city'))}</h2>
      ${(s.by_city || []).map((c) => `<div class="row"><span>${esc(lang === 'et' ? c.name_et : c.name_ru)}</span><b>${esc(c.cnt)}</b></div>`).join('') || `<p class="muted">—</p>`}
    </section>`;
}
