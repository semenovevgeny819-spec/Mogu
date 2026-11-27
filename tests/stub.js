// Эмулятор supabase-js: auth + таблицы + storage + rpc (данные в localStorage)
const LS = { get: (k, d) => JSON.parse(localStorage.getItem(k) || JSON.stringify(d)), set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
const DEF_USERS = { 'anna@test.ee': { id: '11111111-1111-1111-1111-111111111111', pw: 'password1', confirmed: true, lang: 'ru', blocked: false, role: 'user' } };
const CITIES = [{ id: 1, name_ru: 'Вся Эстония', name_et: 'Kogu Eesti' }, { id: 2, name_ru: 'Таллинн', name_et: 'Tallinn' }, { id: 4, name_ru: 'Нарва', name_et: 'Narva' }];
const db = () => LS.get('stub_db', { profiles: { '11111111-1111-1111-1111-111111111111': { id: '11111111-1111-1111-1111-111111111111', display_name: 'Анна', avatar_url: null, city_id: null, bio: '', skills: [], offering: '', seeking: '', rating_avg: 0, rating_count: 0, created_at: '2026-11-01T10:00:00Z' } }, files: {} });
const saveDb = (d) => LS.set('stub_db', d);
export function createClient() {
  const subs = []; const emit = (ev) => subs.forEach((f) => f(ev, null));
  const users = () => LS.get('stub_users', DEF_USERS);
  const init = (async () => {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('access_token')) {
      LS.set('stub_session', { user: { id: DEF_USERS['anna@test.ee'].id, email: 'anna@test.ee' } });
      history.replaceState(null, '', location.pathname); await 0;
      emit(h.get('type') === 'recovery' ? 'PASSWORD_RECOVERY' : 'SIGNED_IN');
    }
  })();
  const session = () => LS.get('stub_session', null);
  const auth = {
    async getSession() { await init; return { data: { session: session() } }; },
    async getUser() { return { data: { user: session()?.user || null } }; },
    onAuthStateChange(f) { subs.push(f); return { data: { subscription: { unsubscribe() {} } } }; },
    async signUp({ email, password, options }) {
      window.__lastSignUp = { email, options }; const u = users();
      if (u[email]) return { data: { user: { identities: [] }, session: null }, error: null };
      u[email] = { id: crypto.randomUUID(), pw: password, confirmed: false, lang: options.data.language, role: 'user' }; LS.set('stub_users', u);
      return { data: { user: { identities: [{}] }, session: null }, error: null };
    },
    async signInWithPassword({ email, password }) {
      const u = users()[email];
      if (!u || u.pw !== password) return { error: { code: 'invalid_credentials', message: 'Invalid login credentials' } };
      if (!u.confirmed) return { error: { code: 'email_not_confirmed', message: 'Email not confirmed' } };
      LS.set('stub_session', { user: { id: u.id, email } }); emit('SIGNED_IN'); return { data: {}, error: null };
    },
    async signOut(o) { window.__signOutScope = o?.scope; localStorage.removeItem('stub_session'); emit('SIGNED_OUT'); return { error: null }; },
    async resetPasswordForEmail(email, o) { window.__lastReset = o; return { error: null }; },
    async updateUser({ password }) { const u = users(); u['anna@test.ee'].pw = password; LS.set('stub_users', u); window.__pwChanged = password; return { error: null }; },
    async resend() { return { error: null }; },
  };
  const me = () => { const s = session(); return s && Object.values(users()).find((u) => u.id === s.user.id); };
  function from(table) {
    const q = { _f: {}, _upd: null };
    q.select = () => q; q.order = () => q; q.limit = () => q;
    q.eq = (c, v) => { q._f[c] = v; return q; };
    q.update = (o) => { q._upd = o; return q; };
    q.then = (res, rej) => run().then(res, rej);
    q.maybeSingle = async () => { const r = await run(); return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error }; };
    async function run() {
      const d = db(); const u = me();
      if (table === 'cities') return { data: CITIES, error: null };
      if (table === 'reviews') return { data: [], error: null };
      if (table === 'users') { const s = session(); return { data: [{ email: s.user.email, role: u.role, is_blocked: !!u.blocked, language: u.lang }], error: null }; }
      if (table === 'profiles') {
        if (q._upd) {
          const id = q._f.id; if (id !== u.id) return { data: null, error: null };
          const o = q._upd;
          if (!o.display_name?.trim()) return { error: { message: 'name_required' } };
          if (o.avatar_url && !o.avatar_url.includes('/avatars/' + id + '/')) return { error: { message: 'avatar_not_allowed' } };
          Object.assign(d.profiles[id], o); saveDb(d); window.__lastProfileUpdate = o; return { data: null, error: null };
        }
        return { data: d.profiles[q._f.id] ? [d.profiles[q._f.id]] : [], error: null };
      }
      return { data: [], error: null };
    }
    return q;
  }
  const storage = { from: (bucket) => ({
    async upload(path, blob, o) { const d = db(); d.files[bucket + '/' + path] = { size: blob.size, type: o.contentType }; saveDb(d); window.__upload = { bucket, path, size: blob.size, type: o.contentType }; return { data: { path }, error: null }; },
    getPublicUrl(path) { return { data: { publicUrl: 'https://stub.supabase.co/storage/v1/object/public/' + bucket + '/' + path } }; },
    async remove(paths) { const d = db(); paths.forEach((p) => delete d.files[bucket + '/' + p]); saveDb(d); (window.__removed ||= []).push(...paths.map((p) => bucket + '/' + p)); return { error: null }; },
    async list(prefix) { const d = db(); return { data: Object.keys(d.files).filter((k) => k.startsWith(bucket + '/' + prefix + '/')).map((k) => ({ name: k.split('/').pop(), id: 'x' })), error: null }; },
  }) };
  return { auth, from, storage, async rpc(n, a) {
    window.__rpc = [n, a];
    if (n === 'delete_my_account') { const u = users(); const s = session(); delete u[s.user.email]; LS.set('stub_users', u); }
    return { error: null };
  } };
}
