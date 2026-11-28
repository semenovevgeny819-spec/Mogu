// Этап 6: жалобы, отзывы, контакты, правила сервиса.
import { sb, view, esc, t, getLang, errText, routes, topbar, bottomNav, showMsg, withBusy, myId, state, logo, langMini } from './core.js';

const REASONS = ['spam', 'fraud', 'offensive', 'prohibited', 'fake', 'other'];

// ---------- Жалоба ----------
// target: { listing_id } | { target_user_id } | оба
export function reportForm(box, target) {
  box.innerHTML = `
    <form class="report" novalidate>
      <b>${esc(t('report_title'))}</b>
      <label class="field"><span>${esc(t('report_reason'))}</span>
        <select name="reason">${REASONS.map((r) => `<option value="${r}">${esc(t('reason_' + r))}</option>`).join('')}</select></label>
      <label class="field"><span>${esc(t('report_details'))} <small class="muted">${esc(t('optional'))}</small></span>
        <textarea name="details" maxlength="2000" rows="3"></textarea></label>
      <button class="btn" type="submit">${esc(t('report_send'))}</button>
      <button class="btn ghost" type="button" data-cancel>${esc(t('cancel'))}</button>
    </form>`;
  const f = box.querySelector('form');
  f.querySelector('[data-cancel]').onclick = () => { box.innerHTML = ''; };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    await withBusy(f.querySelector('[type=submit]'), async () => {
      const uid = await myId();
      const { error } = await sb.from('reports').insert({ reporter_id: uid, reason: f.reason.value, details: f.details.value.trim(), ...target });
      if (error) return showMsg(f, errText(error));
      box.innerHTML = `<div class="flash ok">${esc(t('report_sent'))}</div>`;
    });
  });
  f.reason.focus();
}

// ---------- Контакты (видны только вошедшим) ----------
export async function contactsHtml(profileId) {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return '';
  const { data } = await sb.from('profile_contacts').select('phone, whatsapp, telegram').eq('id', profileId).maybeSingle();
  if (!data || !(data.phone || data.whatsapp || data.telegram)) return '';
  const digits = (s) => s.replace(/[^\d+]/g, '');
  const items = [
    data.phone && `<a class="cbtn" href="tel:${esc(digits(data.phone))}"><span>${esc(t('phone'))}</span><b>${esc(data.phone)}</b></a>`,
    data.whatsapp && `<a class="cbtn" href="https://wa.me/${esc(digits(data.whatsapp).replace('+', ''))}" target="_blank" rel="noopener"><span>WhatsApp</span><b>${esc(data.whatsapp)}</b></a>`,
    data.telegram && `<a class="cbtn" href="https://t.me/${esc(data.telegram.replace('@', ''))}" target="_blank" rel="noopener"><span>Telegram</span><b>${esc(data.telegram)}</b></a>`,
  ].filter(Boolean);
  return `<section class="psec"><h2>${esc(t('contacts'))}</h2><div class="contacts">${items.join('')}</div></section>`;
}

export async function loadMyContacts(uid) {
  const { data } = await sb.from('profile_contacts').select('phone, whatsapp, telegram').eq('id', uid).maybeSingle();
  return data || { phone: '', whatsapp: '', telegram: '' };
}
export async function saveMyContacts(uid, c) {
  const clean = (v) => (v || '').trim() || null;
  const row = { id: uid, phone: clean(c.phone), whatsapp: clean(c.whatsapp), telegram: clean(c.telegram) };
  if (row.telegram && !row.telegram.startsWith('@')) row.telegram = '@' + row.telegram;
  if (!row.phone && !row.whatsapp && !row.telegram) {
    const { error } = await sb.from('profile_contacts').delete().eq('id', uid);
    return error;
  }
  const { error } = await sb.from('profile_contacts').upsert(row, { onConflict: 'id' });
  return error;
}

// ---------- Отзыв ----------
export function reviewForm(box, targetId, existing, onDone) {
  let rating = existing?.rating || 0;
  box.innerHTML = `
    <form class="review" novalidate>
      <b>${esc(t(existing ? 'review_edit' : 'review_leave'))}</b>
      <div class="stars-in" role="radiogroup" aria-label="${esc(t('rating'))}">
        ${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" data-star="${n}" aria-label="${n}" aria-checked="${n === rating}">★</button>`).join('')}
      </div>
      <label class="field"><span>${esc(t('review_text'))} <small class="muted">${esc(t('optional'))}</small></span>
        <textarea name="body" maxlength="2000" rows="3" placeholder="${esc(t('review_ph'))}">${esc(existing?.body || '')}</textarea></label>
      <button class="btn" type="submit">${esc(t('review_send'))}</button>
      <button class="btn ghost" type="button" data-cancel>${esc(t('cancel'))}</button>
    </form>`;
  const f = box.querySelector('form');
  const draw = () => f.querySelectorAll('[data-star]').forEach((b) => { const on = +b.dataset.star <= rating; b.classList.toggle('on', on); b.setAttribute('aria-checked', +b.dataset.star === rating); });
  f.querySelectorAll('[data-star]').forEach((b) => b.addEventListener('click', () => { rating = +b.dataset.star; draw(); }));
  draw();
  f.querySelector('[data-cancel]').onclick = () => { box.innerHTML = ''; };
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!rating) return showMsg(f, t('err_rating'));
    await withBusy(f.querySelector('[type=submit]'), async () => {
      const uid = await myId();
      const { error } = await sb.from('reviews').upsert({ author_id: uid, target_id: targetId, rating, body: f.body.value.trim() }, { onConflict: 'author_id,target_id' });
      if (error) return showMsg(f, errText(error));
      onDone?.();
    });
  });
}

// ---------- Правила сервиса ----------
const TERMS = {
  ru: [
    ['Что такое МОГУ', 'МОГУ — бесплатная площадка, где люди публикуют объявления о навыках, услугах и помощи и общаются между собой. Администрация МОГУ не является стороной договорённостей между пользователями, не оказывает услуги из объявлений и не участвует в расчётах.'],
    ['Ответственность', 'Мы не проверяем личность, квалификацию, лицензии и репутацию пользователей, не гарантируем качество, сроки, безопасность и законность услуг, а также правдивость объявлений, фото и отзывов. Все договорённости, работы и оплаты вы совершаете напрямую с другим пользователем, на свой риск. Администрация не возмещает убытки, возникшие из сделок и общения между пользователями, — в пределах, допускаемых законодательством Эстонии и ЕС.'],
    ['Советы безопасности', 'Договаривайтесь о цене, сроках и результате заранее и письменно в чате. Не переводите предоплату незнакомым. Проверяйте отзывы. Встречайтесь в людных местах. Не сообщайте пароли, коды из SMS и банковские данные.'],
    ['Запрещено', 'Порнография и интимные услуги; насилие и угрозы; наркотики, оружие и другие запрещённые товары и услуги; мошенничество и спам; оскорбления и дискриминация; чужие фото и персональные данные без согласия; объявления, нарушающие закон.'],
    ['Модерация', 'Фото проверяются автоматически, а на объявления, профили и сообщения можно пожаловаться. Администрация вправе без предупреждения скрыть или удалить материалы и заблокировать аккаунт за нарушение правил.'],
    ['Ваша ответственность', 'Вы отвечаете за содержание своих объявлений, фото и сообщений, а также за соблюдение законов, включая налоги и регистрацию предпринимательской деятельности, если она требуется.'],
    ['Данные', 'Мы храним адрес почты, данные профиля, объявления, фото и переписку — только для работы сервиса — у поставщика инфраструктуры Supabase. Контакты в профиле необязательны и видны только вошедшим пользователям. Мы не продаём ваши данные. Удалить аккаунт и все данные можно в профиле.'],
    ['Возраст', 'Пользоваться сервисом можно с 18 лет.'],
    ['Изменения', 'Правила могут обновляться; актуальная версия всегда на этой странице. Продолжая пользоваться сервисом, вы соглашаетесь с ней.'],
  ],
  et: [
    ['Mis on MOGU', 'MOGU on tasuta platvorm, kus inimesed avaldavad kuulutusi oskuste, teenuste ja abi kohta ning suhtlevad omavahel. MOGU haldaja ei ole kasutajatevaheliste kokkulepete osapool, ei osuta kuulutustes pakutud teenuseid ega osale arveldustes.'],
    ['Vastutus', 'Me ei kontrolli kasutajate isikut, kvalifikatsiooni, litsentse ega mainet ning ei taga teenuste kvaliteeti, tähtaegu, ohutust ja seaduslikkust ega kuulutuste, fotode ja arvustuste tõesust. Kõik kokkulepped, tööd ja maksed teete otse teise kasutajaga omal vastutusel. Haldaja ei hüvita kasutajatevahelistest tehingutest ja suhtlusest tekkinud kahju — Eesti ja EL õigusega lubatud ulatuses.'],
    ['Ohutusnõuanded', 'Leppige hind, tähtaeg ja tulemus eelnevalt kirjalikult vestluses kokku. Ärge tehke võõrastele ettemakset. Vaadake arvustusi. Kohtuge rahvarohketes kohtades. Ärge avaldage paroole, SMS-koode ega pangaandmeid.'],
    ['Keelatud', 'Pornograafia ja intiimteenused; vägivald ja ähvardused; narkootikumid, relvad ja muud keelatud kaubad ja teenused; pettus ja rämpspost; solvangud ja diskrimineerimine; võõrad fotod ja isikuandmed ilma nõusolekuta; seadust rikkuvad kuulutused.'],
    ['Modereerimine', 'Fotosid kontrollitakse automaatselt ning kuulutuste, profiilide ja sõnumite kohta saab esitada kaebuse. Haldajal on õigus reeglite rikkumisel ilma hoiatuseta materjale peita või kustutada ja konto blokeerida.'],
    ['Sinu vastutus', 'Vastutad oma kuulutuste, fotode ja sõnumite sisu ning seaduste täitmise eest, sh maksud ja vajadusel ettevõtluse registreerimine.'],
    ['Andmed', 'Hoiame e-posti aadressi, profiiliandmeid, kuulutusi, fotosid ja vestlusi — ainult teenuse toimimiseks — infrastruktuuri pakkuja Supabase juures. Profiili kontaktid on vabatahtlikud ja nähtavad ainult sisseloginud kasutajatele. Me ei müü sinu andmeid. Konto ja kõik andmed saab kustutada profiilis.'],
    ['Vanus', 'Teenust saab kasutada alates 18. eluaastast.'],
    ['Muudatused', 'Reegleid võidakse uuendada; kehtiv versioon on alati sellel lehel. Teenuse kasutamist jätkates nõustud sellega.'],
  ],
};
routes.terms = async () => {
  const { data: { session } } = await sb.auth.getSession();
  const L = getLang() === 'et' ? 'et' : 'ru';
  view.innerHTML = (session ? topbar(t('terms_title'), { back: 'me' }) : `<header class="bar"><a class="icon-btn" href="#login" data-back aria-label="${esc(t('back'))}">←</a><div class="bar-title">${esc(t('terms_title'))}</div>${langMini()}</header>`) + `
    <div class="page terms">
      <h1>${esc(t('terms_title'))}</h1>
      <p class="muted small">${esc(t('terms_updated'))}</p>
      ${TERMS[L].map(([h, p]) => `<section><h2>${esc(h)}</h2><p>${esc(p)}</p></section>`).join('')}
    </div>` + (session ? bottomNav('') : '');
};
