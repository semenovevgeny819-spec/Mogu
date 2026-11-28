// Этап 5: поиск и фильтры.
import { sb, view, esc, t, errText, routes, state, topbar, bottomNav, getCities, cityName, getCategories, catName,
         listingCard, LISTING_COLS, withBusy } from './core.js';

const PAGE = 20;
const DEFAULTS = { q: '', type: 'all', cat: null, city: null, free: false, exchange: false, remote: false, min: '', max: '', sort: 'new' };
const KEY = 'mogu_search';

function loadState(catParam) {
  let st = { ...DEFAULTS };
  try { Object.assign(st, JSON.parse(sessionStorage.getItem(KEY) || '{}')); } catch {}
  if (catParam && /^\d+$/.test(catParam)) st = { ...DEFAULTS, cat: Number(catParam) }; // пришли из категории
  return st;
}
const saveState = (st) => { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const activeFilters = (st) => [st.cat, st.city, st.free, st.exchange, st.remote, st.min !== '', st.max !== '', st.sort !== 'new'].filter(Boolean).length;

routes.find = async (param) => {
  const st = loadState(param);
  if (param) { saveState(st); history.replaceState(null, '', '#find'); state.param = null; } // категория применена — дальше обычный поиск
  let offset = 0, seq = 0;
  view.innerHTML = topbar(t('nav_find')) + `
    <div class="page">
      <form class="searchbar" id="sf" role="search">
        <input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${esc(t('search_ph'))}" value="${esc(st.q)}" aria-label="${esc(t('search_ph'))}">
        <button type="button" class="fbtn" id="fbtn" aria-expanded="false" aria-controls="fpanel">${esc(t('filters'))}<b id="fcount"></b></button>
      </form>
      <div class="seg three" role="group" aria-label="${esc(t('feed_filter'))}">
        ${['all', 'offer', 'request'].map((k) => `<button type="button" data-type="${k}" aria-pressed="${k === st.type}">${esc(t('feed_' + k))}</button>`).join('')}
      </div>
      <div class="cats scroll" id="cats"></div>
      <div class="fpanel" id="fpanel" hidden></div>
      <div class="rhead2"><span id="rinfo" class="muted small"></span><button type="button" class="link-btn" id="reset" hidden>${esc(t('reset_filters'))}</button></div>
      <div id="res" class="lgrid"></div>
      <button class="btn ghost" id="more" hidden>${esc(t('show_more'))}</button>
    </div>` + bottomNav('find');

  const $ = (s) => view.querySelector(s);
  const page = $('.page');
  const alive = () => page.isConnected; // экран ещё открыт (пользователь мог уйти)
  let cats, cities;
  try { [cats, cities] = await Promise.all([getCategories(), getCities()]); }
  catch (e) { $('#res').innerHTML = `<div class="flash err">${esc(errText(e))}</div>`; return; }

  const drawCats = () => {
    $('#cats').innerHTML = `<button type="button" data-cat="" aria-pressed="${!st.cat}">${esc(t('all_categories'))}</button>` +
      cats.map((c) => `<button type="button" data-cat="${c.id}" aria-pressed="${st.cat === c.id}"><span aria-hidden="true">${esc(c.icon)}</span>${esc(catName(c))}</button>`).join('');
    const on = $('#cats [aria-pressed=true]'); if (on && st.cat) on.scrollIntoView({ inline: 'center', block: 'nearest' });
  };
  const drawPanel = () => {
    $('#fpanel').innerHTML = `
      <label class="field"><span>${esc(t('city'))}</span><select id="fcity"><option value="">${esc(t('any_city'))}</option>
        ${cities.filter((c) => c.id !== 1).map((c) => `<option value="${c.id}" ${st.city === c.id ? 'selected' : ''}>${esc(cityName(c))}</option>`).join('')}</select>
        <small class="hint">${esc(t('city_hint'))}</small></label>
      <div class="field"><span>${esc(t('price_range'))}</span>
        <div class="range"><input id="fmin" type="number" inputmode="decimal" min="0" placeholder="${esc(t('from'))}" value="${esc(st.min)}"><span>—</span>
        <input id="fmax" type="number" inputmode="decimal" min="0" placeholder="${esc(t('to'))}" value="${esc(st.max)}"><span>€</span></div></div>
      <label class="check"><input type="checkbox" id="ffree" ${st.free ? 'checked' : ''}> <span>${esc(t('only_free'))}</span></label>
      <label class="check"><input type="checkbox" id="fex" ${st.exchange ? 'checked' : ''}> <span>${esc(t('only_exchange'))}</span></label>
      <label class="check"><input type="checkbox" id="frem" ${st.remote ? 'checked' : ''}> <span>${esc(t('only_remote'))}</span></label>
      <label class="field"><span>${esc(t('sort'))}</span><select id="fsort">
        ${['new', 'relevance', 'price_asc', 'price_desc'].map((k) => `<option value="${k}" ${st.sort === k ? 'selected' : ''}>${esc(t('sort_' + k))}</option>`).join('')}</select></label>
      <button type="button" class="btn" id="fapply">${esc(t('show_results'))}</button>`;
    $('#fapply').onclick = () => {
      st.city = $('#fcity').value ? Number($('#fcity').value) : null;
      st.min = $('#fmin').value; st.max = $('#fmax').value;
      if (st.min !== '' && st.max !== '' && Number(st.min) > Number(st.max)) [st.min, st.max] = [st.max, st.min];
      st.free = $('#ffree').checked; st.exchange = $('#fex').checked; st.remote = $('#frem').checked;
      st.sort = $('#fsort').value;
      togglePanel(false); run(true);
    };
  };
  const togglePanel = (open) => {
    const p = $('#fpanel'); p.hidden = !open; $('#fbtn').setAttribute('aria-expanded', open);
    if (open) { drawPanel(); p.querySelector('select')?.focus({ preventScroll: true }); }
  };
  const drawCount = () => {
    const n = activeFilters(st);
    $('#fcount').textContent = n ? ` · ${n}` : '';
    $('#reset').hidden = !(n || st.q || st.type !== 'all');
  };

  async function run(reset) {
    if (!alive()) return;
    const my = ++seq;
    saveState(st); drawCount();
    if (reset) { offset = 0; $('#res').innerHTML = `<p class="muted">${esc(t('loading'))}</p>`; $('#more').hidden = true; }
    const { data, error } = await sb.rpc('search_listings', {
      q: st.q.trim() || null,
      p_type: st.type === 'all' ? null : st.type,
      p_category: st.cat, p_city: st.city,
      p_free_only: st.free, p_exchange: st.exchange, p_remote: st.remote,
      p_price_min: st.min === '' ? null : Number(st.min), p_price_max: st.max === '' ? null : Number(st.max),
      p_sort: st.sort === 'new' && st.q.trim() ? 'relevance' : st.sort,
      p_limit: PAGE, p_offset: offset,
    }).select(LISTING_COLS);
    if (my !== seq || !alive()) return; // ответ на устаревший запрос или экран уже закрыт
    if (reset) $('#res').innerHTML = '';
    if (error) { $('#res').innerHTML = `<div class="flash err">${esc(errText(error))}</div>`; return; }
    if (!data.length && offset === 0) {
      $('#res').innerHTML = `<div class="empty"><p>${esc(t('nothing_found'))}</p>
        <a class="btn" href="#new/request">${esc(t('post_request'))}</a></div>`;
      $('#rinfo').textContent = '';
      return;
    }
    $('#res').insertAdjacentHTML('beforeend', data.map((l) => listingCard(l, cats, cities)).join(''));
    offset += data.length;
    $('#rinfo').textContent = t(data.length < PAGE && offset === data.length ? 'found_n' : 'found_n_plus', { n: offset });
    $('#more').hidden = data.length < PAGE;
  }

  // события
  let timer;
  $('#q').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { if (!alive()) return; st.q = $('#q').value; run(true); }, 350); });
  $('#sf').addEventListener('submit', (e) => { e.preventDefault(); clearTimeout(timer); st.q = $('#q').value; $('#q').blur(); run(true); });
  view.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => {
    st.type = b.dataset.type; view.querySelectorAll('[data-type]').forEach((x) => x.setAttribute('aria-pressed', x === b)); run(true);
  }));
  $('#cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    st.cat = b.dataset.cat ? Number(b.dataset.cat) : null; drawCats(); run(true);
  });
  $('#fbtn').onclick = () => togglePanel($('#fpanel').hidden);
  $('#reset').onclick = () => {
    Object.assign(st, DEFAULTS); $('#q').value = '';
    view.querySelectorAll('[data-type]').forEach((x) => x.setAttribute('aria-pressed', x.dataset.type === 'all'));
    drawCats(); togglePanel(false); run(true);
  };
  $('#more').onclick = () => withBusy($('#more'), () => run(false));

  drawCats();
  await run(true);
};
