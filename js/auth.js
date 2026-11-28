// Этап 2: регистрация, вход, подтверждение почты, восстановление пароля.
import { sb, view, esc, t, getLang, state, BASE_URL, EMAIL_RE, errText, logo, langMini, langPicker,
         takeFlash, field, showError, showMsg, withBusy, routes, go, HOME } from './core.js';

function shell(title, body, { back = false } = {}) {
  return `
    <section class="auth">
      <div class="top"><div class="brand">${logo}<div><div class="word">МОГУ</div><div class="tag">${esc(t('tagline'))}</div></div></div>${langMini()}</div>
      <h1>${esc(title)}</h1>
      ${takeFlash()}
      ${body}
      ${back ? `<a class="link" href="#login">${esc(t('link_back'))}</a>` : ''}
    </section>`;
}

async function resend(email, form) {
  const { error } = await sb.auth.resend({ type: 'signup', email, options: { emailRedirectTo: BASE_URL } });
  if (error) return showError(form, errText(error));
  showMsg(form, t('sent_again'), 'ok');
}

routes.login = () => {
  view.innerHTML = shell(t('login_title'), `
    <form id="f" novalidate>
      ${field('email', t('email'), 'email', 'autocomplete="email" inputmode="email" required')}
      ${field('password', t('password'), 'password', 'autocomplete="current-password" required')}
      <button class="btn" type="submit">${esc(t('btn_login'))}</button>
      <div class="resend" hidden><button type="button" class="btn ghost">${esc(t('btn_resend'))}</button></div>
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
      if (!error) return; // onAuthStateChange откроет профиль
      showError(f, errText(error));
      if (error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message)) {
        const r = f.querySelector('.resend'); r.hidden = false;
        r.querySelector('button').onclick = () => resend(email, f);
      }
    });
  });
};

routes.register = () => {
  view.innerHTML = shell(t('register_title'), `
    <form id="f" novalidate>
      ${field('name', t('name'), 'text', 'autocomplete="given-name" maxlength="60" required')}
      ${field('email', t('email'), 'email', 'autocomplete="email" inputmode="email" required')}
      ${field('password', t('password'), 'password', 'autocomplete="new-password" minlength="8" required aria-describedby="ph"')}
      <small id="ph" class="hint">${esc(t('hint_password'))}</small>
      ${field('password2', t('password_repeat'), 'password', 'autocomplete="new-password" required')}
      <div class="field"><span>${esc(t('language'))}</span>${langPicker()}</div>
      <label class="check"><input type="checkbox" id="agree"> <span>${esc(t('agree_pre'))} <a href="#terms">${esc(t('agree_link'))}</a></span></label>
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
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) return showError(f, t('err_exists'));
      if (data.session) return;
      state.pendingEmail = email;
      go('check');
    });
  });
};

routes.check = () => {
  const email = state.pendingEmail;
  if (!email) return go('login');
  view.innerHTML = shell(t('check_email_title'), `
    <div class="mail-art" aria-hidden="true">✉</div>
    <p>${esc(t('check_email_text', { email }))}</p>
    <p class="muted">${esc(t('check_email_spam'))}</p>
    <form id="f"><button class="btn ghost" type="button" id="resend">${esc(t('btn_resend'))}</button></form>`, { back: true });
  const f = view.querySelector('#f');
  f.querySelector('#resend').onclick = () => resend(email, f);
};

routes.forgot = () => {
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
      state.flash = { type: 'ok', text: t('reset_sent') };
      routes.forgot();
    });
  });
};

routes.reset = () => {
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
      state.recoveryMode = false;
      state.flash = { type: 'ok', text: t('password_saved') };
      go(HOME);
    });
  });
};
