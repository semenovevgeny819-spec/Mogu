// Эмулятор supabase-js (auth + таблицы с упрощённым RLS + storage + rpc), данные в localStorage
const LS = { get: (k, d) => JSON.parse(localStorage.getItem(k) || JSON.stringify(d)), set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
const A = '11111111-1111-1111-1111-111111111111', M = '22222222-2222-2222-2222-222222222222';
const DEF_USERS = { 'anna@test.ee': { id: A, pw: 'password1', confirmed: true, lang: 'ru', blocked: false, role: 'user' },
                    'mart@x.ee': { id: M, pw: 'password2', confirmed: true, lang: 'et', blocked: false, role: 'user' } };
const CITIES = [{ id: 1, name_ru: 'Вся Эстония', name_et: 'Kogu Eesti' }, { id: 2, name_ru: 'Таллинн', name_et: 'Tallinn' }, { id: 4, name_ru: 'Нарва', name_et: 'Narva' }];
const CATS = [{ id: 1, slug: 'repair', name_ru: 'Ремонт и строительство', name_et: 'Remont ja ehitus', icon: '🔨', sort_order: 10, is_active: true },
              { id: 4, slug: 'education', name_ru: 'Обучение и образование', name_et: 'Õpe ja haridus', icon: '📚', sort_order: 40, is_active: true }];
const prof = (id, name) => ({ id, display_name: name, avatar_url: null, city_id: null, bio: '', skills: [], offering: '', seeking: '', rating_avg: 0, rating_count: 0, created_at: '2026-11-01T10:00:00Z' });
const DEF_DB = { profiles: [prof(A, 'Анна'), prof(M, 'Mart')], listings: [], listing_images: [], favorites: [], files: {}, conversations: [], messages: [], reviews: [], reports: [], profile_contacts: [] };
const db = () => { const d = LS.get('stub_db', DEF_DB); for (const k of ['conversations','messages','reviews','reports','profile_contacts','listing_images','favorites','listings']) d[k] ||= []; d.files ||= {}; return d; };
const saveDb = (d) => LS.set('stub_db', d);
export function createClient() {
  const subs = []; const emit = (ev) => subs.forEach((f) => f(ev, null));
  const users = () => LS.get('stub_users', DEF_USERS);
  const init = (async () => {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('access_token')) {
      LS.set('stub_session', { user: { id: A, email: 'anna@test.ee' } });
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
  const meUser = () => { const s = session(); return s && Object.values(users()).find((u) => u.id === s.user.id); };
  const uidNow = () => session()?.user?.id || null;
  const visibleListing = (l) => l.status === 'active' || l.user_id === uidNow();
  const withEmbeds = (d, l) => ({ ...l,
    images: d.listing_images.filter((i) => i.listing_id === l.id),
    author: (() => { const p = d.profiles.find((p) => p.id === l.user_id); return p && { id: p.id, display_name: p.display_name, avatar_url: p.avatar_url, rating_avg: p.rating_avg, rating_count: p.rating_count, city_id: p.city_id }; })() });
  function from(table) {
    const q = { f: [], op: 'select', val: null, ord: null, rng: null, opts: {} };
    q.select = (cols, opts = {}) => { if (q.op === 'select') { q.opts = opts; q.cols = cols; } else q.returning = true; return q; };
    q.eq = (c, v) => { q.f.push((r) => r[c] === v); return q; };
    q.in = (c, vs) => { q.f.push((r) => vs.includes(r[c])); return q; };
    q.order = (c, o = {}) => { q.ord = [c, o.ascending !== false]; return q; };
    q.range = (a, b) => { q.rng = [a, b]; return q; };
    q.limit = (n) => { q.rng = [0, n - 1]; return q; };
    q.insert = (v) => { q.op = 'insert'; q.val = v; return q; };
    q.upsert = (v, o) => { q.op = 'upsert'; q.val = v; return q; };
    q.single = async () => { const r = await run(); return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error }; };
    q.update = (v) => { q.op = 'update'; q.val = v; return q; };
    q.delete = () => { q.op = 'delete'; return q; };
    q.then = (res, rej) => run().then(res, rej);
    q.maybeSingle = async () => { const r = await run(); return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error }; };
    const match = (r) => q.f.every((fn) => fn(r));
    async function run() {
      const d = db(); const u = meUser(); const uid = uidNow();
      // как PostgREST: связь listings→profiles неоднозначна без явного указания внешнего ключа
      if (q.op === 'select' && /(^|[\s,(:])profiles\(/.test(q.cols || '') && ['listings', 'favorites', 'reviews'].includes(table))
        return { data: null, error: { code: 'PGRST201', message: "Could not embed because more than one relationship was found for 'listings' and 'profiles'" } };
      if (table === 'cities') return { data: CITIES, error: null };
      const isPart = (c) => c && (c.user_a === uid || c.user_b === uid);
      if (table === 'conversations') {
        const rows = d.conversations.filter((c) => isPart(c) && match(c)).map((c) => ({ ...c, listing: (() => { const l = d.listings.find((l) => l.id === c.listing_id && visibleListing(l)); return l ? { id: l.id, title: l.title } : null; })() }));
        return { data: rows, error: null };
      }
      if (table === 'messages') {
        if (q.op === 'insert') {
          const c = d.conversations.find((c) => c.id === q.val.conversation_id);
          if (!isPart(c) || q.val.sender_id !== uid) return { error: { code: '42501', message: 'new row violates row-level security policy' } };
          const other = c.user_a === uid ? c.user_b : c.user_a;
          if (Object.values(users()).find((x) => x.id === other)?.blocked) return { error: { code: '42501', message: 'row-level security' } };
          const m = { id: crypto.randomUUID(), conversation_id: c.id, sender_id: uid, body: q.val.body.trim(), created_at: new Date().toISOString(), read_at: null };
          d.messages.push(m); c.last_message_at = m.created_at; c.last_message_preview = m.body.slice(0, 120); saveDb(d);
          setTimeout(() => window.__emit?.('INSERT', 'messages', m), 30);
          return { data: q.returning ? [m] : null, error: null };
        }
        let rows = d.messages.filter((m) => isPart(d.conversations.find((c) => c.id === m.conversation_id)) && match(m));
        if (q.ord) { const [c, asc] = q.ord; rows = rows.slice().sort((a, b) => (a[c] > b[c] ? 1 : -1) * (asc ? 1 : -1)); }
        if (q.rng) rows = rows.slice(q.rng[0], q.rng[1] + 1);
        return { data: rows, error: null };
      }
      if (table === 'profile_contacts') {
        if (!uid) return { error: { code: '42501', message: 'permission denied for table profile_contacts' } };
        if (q.op === 'upsert') {
          const v = q.val; if (v.id !== uid) return { error: { code: '42501', message: 'row-level security' } };
          if (v.phone && !/^\+?[0-9 ()-]{5,20}$/.test(v.phone)) return { error: { code: '23514', message: 'new row for relation "profile_contacts" violates check constraint "profile_contacts_phone_check"' } };
          if (v.telegram && !/^@?[A-Za-z0-9_]{4,32}$/.test(v.telegram)) return { error: { code: '23514', message: 'violates check constraint "profile_contacts_telegram_check"' } };
          d.profile_contacts = d.profile_contacts.filter((x) => x.id !== uid); d.profile_contacts.push(v); saveDb(d); window.__contacts = v; return { data: null, error: null };
        }
        if (q.op === 'delete') { d.profile_contacts = d.profile_contacts.filter((x) => !(x.id === uid && match(x))); saveDb(d); window.__contacts = null; return { data: null, error: null }; }
        return { data: d.profile_contacts.filter(match), error: null };
      }
      if (table === 'reports') {
        if (q.op === 'insert') { if (q.val.reporter_id !== uid) return { error: { code: '42501', message: 'rls' } }; d.reports.push({ ...q.val, status: 'open' }); saveDb(d); window.__report = q.val; return { data: null, error: null }; }
        return { data: d.reports.filter((r) => r.reporter_id === uid && match(r)), error: null };
      }
      if (table === 'reviews') {
        if (q.op === 'upsert') {
          const v = q.val;
          const had = d.conversations.some((c) => isPart(c) && (c.user_a === v.target_id || c.user_b === v.target_id) && c.last_message_at);
          if (!had) return { error: { code: 'P0001', message: 'review_requires_conversation' } };
          d.reviews = d.reviews.filter((r) => !(r.author_id === uid && r.target_id === v.target_id));
          d.reviews.push({ ...v, author_id: uid, created_at: new Date().toISOString() });
          const mine = d.reviews.filter((r) => r.target_id === v.target_id); const p = d.profiles.find((p) => p.id === v.target_id);
          p.rating_count = mine.length; p.rating_avg = mine.reduce((a, r) => a + r.rating, 0) / mine.length; saveDb(d); return { data: null, error: null };
        }
        return { data: d.reviews.filter(match).map((r) => ({ ...r, author: (({ id, display_name, avatar_url }) => ({ id, display_name, avatar_url }))(d.profiles.find((p) => p.id === r.author_id)) })), error: null };
      }
      if (table === 'categories') return { data: CATS, error: null };
      if (table === 'users') { const s = session(); return { data: [{ email: s.user.email, role: u.role, is_blocked: !!u.blocked, language: u.lang }], error: null }; }
      if (table === 'listings' && q.op === 'insert' && q.val.pinned_until) q.val = { ...q.val, pinned_until: null };
      if (table === 'profiles' && q.op === 'update') {
        const p = d.profiles.find((p) => match(p) && p.id === uid); if (!p) return { data: null, error: null };
        const o = q.val;
        if (!o.display_name?.trim()) return { error: { message: 'name_required' } };
        if (o.avatar_url && !o.avatar_url.includes('/avatars/' + uid + '/')) return { error: { message: 'avatar_not_allowed' } };
        Object.assign(p, o); saveDb(d); window.__lastProfileUpdate = o; return { data: null, error: null };
      }
      let rows = d[table] || [];
      if (table === 'listings') rows = rows.filter(visibleListing);
      if (table === 'listing_images') rows = rows.filter((i) => { const l = d.listings.find((l) => l.id === i.listing_id); return l && visibleListing(l); });
      if (table === 'favorites') rows = rows.filter((f) => f.user_id === uid);
      if (q.op === 'insert') {
        const v = { ...q.val };
        if (table === 'listings') {
          if (v.user_id !== uid) return { error: { code: '42501', message: 'new row violates row-level security policy' } };
          Object.assign(v, { status: 'active', views_count: 0, created_at: new Date().toISOString(), moderation_note: null });
          if (v.price_type === 'free' || v.price_type === 'negotiable') v.price = null;
        }
        if (table === 'listing_images') {
          const l = d.listings.find((l) => l.id === v.listing_id);
          if (!l || l.user_id !== uid) return { error: { code: '42501', message: 'row-level security' } };
          if (!v.storage_path.startsWith(l.user_id + '/' + l.id + '/') || (v.thumb_path && !v.thumb_path.startsWith(l.user_id + '/' + l.id + '/'))) return { error: { message: 'image_path_not_allowed' } };
          if (d.listing_images.filter((i) => i.listing_id === l.id).length >= 5) return { error: { message: 'too_many_images' } };
          v.id = crypto.randomUUID();
        }
        if (table === 'favorites' && v.user_id !== uid) return { error: { code: '42501', message: 'row-level security' } };
        d[table].push(v); saveDb(d); (window.__inserts ||= []).push([table, v]); return { data: null, error: null };
      }
      if (q.op === 'update') {
        const own = (r) => table === 'listings' ? r.user_id === uid : table === 'listing_images' ? d.listings.find((l) => l.id === r.listing_id)?.user_id === uid : true;
        const admin = ['admin', 'moderator'].includes(u?.role);
        d[table].filter((r) => match(r) && (own(r) || (admin && table === 'listings')) && (table !== 'listings' || visibleListing(r) || admin)).forEach((r) => {
          const v = { ...q.val }; if (table === 'listings' && !admin) delete v.pinned_until;
          Object.assign(r, v);
          if (table === 'listings' && (r.price_type === 'free' || r.price_type === 'negotiable')) r.price = null;
        });
        saveDb(d); return { data: null, error: null };
      }
      if (q.op === 'delete') {
        const own = (r) => table === 'listings' ? r.user_id === uid : table === 'listing_images' ? d.listings.find((l) => l.id === r.listing_id)?.user_id === uid : r.user_id === uid;
        const del = d[table].filter((r) => match(r) && own(r)).map((r) => r);
        d[table] = d[table].filter((r) => !del.includes(r));
        if (table === 'listings') { const ids = del.map((r) => r.id); d.listing_images = d.listing_images.filter((i) => !ids.includes(i.listing_id)); d.favorites = d.favorites.filter((f) => !ids.includes(f.listing_id)); }
        saveDb(d); return { data: null, error: null };
      }
      rows = rows.filter(match);
      if (q.opts.head) return { data: null, count: rows.length, error: null };
      if (q.ord) { const [c, asc] = q.ord; rows = rows.slice().sort((a, b) => (a[c] > b[c] ? 1 : -1) * (asc ? 1 : -1)); }
      if (q.rng) rows = rows.slice(q.rng[0], q.rng[1] + 1);
      if (table === 'listings') rows = rows.map((l) => withEmbeds(d, l));
      if (table === 'favorites') rows = rows.map((f) => { const l = d.listings.find((l) => l.id === f.listing_id); return { ...f, listing: l && visibleListing(l) ? withEmbeds(d, l) : null }; });
      if (table === 'profiles') rows = rows.map((p) => ({ ...p }));
      return { data: rows, error: null };
    }
    return q;
  }
  const storage = { from: (bucket) => ({
    async upload(path, blob, o) { const d = db(); d.files[bucket + '/' + path] = { size: blob.size, type: o.contentType }; saveDb(d); (window.__uploads ||= []).push({ bucket, path, size: blob.size, type: o.contentType }); window.__upload = window.__uploads.at(-1); return { data: { path }, error: null }; },
    getPublicUrl(path) { return { data: { publicUrl: 'https://stub.supabase.co/storage/v1/object/public/' + bucket + '/' + path } }; },
    async remove(paths) { const d = db(); paths.forEach((p) => delete d.files[bucket + '/' + p]); saveDb(d); (window.__removed ||= []).push(...paths.map((p) => bucket + '/' + p)); return { error: null }; },
    async list(prefix) { const d = db(); const pre = bucket + '/' + prefix + '/'; const names = new Map();
      Object.keys(d.files).filter((k) => k.startsWith(pre)).forEach((k) => { const rest = k.slice(pre.length).split('/'); names.set(rest[0], rest.length > 1 ? null : 'x'); });
      return { data: [...names].map(([name, id]) => ({ name, id })), error: null }; },
  }) };
  function searchListings(a) {
    const d = db(); const now = new Date();
    const stem = (w) => w.toLowerCase().slice(0, Math.max(3, w.length - 2));
    const words = (a.q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2).map(stem);
    let rows = d.listings.filter((l) => l.status === 'active').filter((l) => {
      if (words.length) {
        const prof = d.profiles.find((p) => p.id === l.user_id);
        const text = (l.title + ' ' + (l.description || '')).toLowerCase();
        const skills = l.type === 'offer' ? (prof?.skills || []).join(' ').toLowerCase() : '';
        const has = (txt) => words.every((w) => txt.split(/[^\p{L}\p{N}]+/u).some((t) => t.startsWith(w)));
        if (!has(text) && !has(skills)) return false;
      }
      if (a.p_type && l.type !== a.p_type) return false;
      if (a.p_category && l.category_id !== a.p_category) return false;
      if (a.p_city && !(l.city_id === a.p_city || l.remote_ok || l.city_id === 1)) return false;
      if (a.p_free_only && l.price_type !== 'free') return false;
      if (a.p_exchange && !l.exchange_ok) return false;
      if (a.p_remote && !l.remote_ok) return false;
      if (a.p_price_min != null && !(l.price != null && l.price >= a.p_price_min)) return false;
      if (a.p_price_max != null && !(l.price_type === 'free' || (l.price != null && l.price <= a.p_price_max))) return false;
      return true;
    });
    const pin = (l) => (['new', 'relevance'].includes(a.p_sort || 'new') && l.pinned_until && new Date(l.pinned_until) > now ? 0 : 1);
    rows.sort((x, y) => pin(x) - pin(y)
      || (a.p_sort === 'price_asc' ? (x.price || 0) - (y.price || 0) : 0)
      || (a.p_sort === 'price_desc' ? (y.price ?? -1) - (x.price ?? -1) : 0)
      || (y.created_at > x.created_at ? 1 : -1));
    window.__lastSearch = a;
    return rows.slice(a.p_offset || 0, (a.p_offset || 0) + (a.p_limit || 20)).map((l) => withEmbeds(d, l));
  }
  const channels = [];
  window.__emit = (event, table, row) => channels.forEach((ch) => ch.handlers.forEach((h) => {
    if (h.f.event !== event || h.f.table !== table) return;
    if (h.f.filter) { const [col, v] = h.f.filter.split('=eq.'); if (row[col] !== v) return; }
    const c = db().conversations.find((c) => c.id === row.conversation_id); const uid = uidNow();
    if (table === 'messages' && !(c && (c.user_a === uid || c.user_b === uid))) return;
    h.cb({ new: row });
  }));
  // «другой человек» пишет: используется тестами
  window.__stubIncoming = (convId, fromId, body) => {
    const d = db(); const c = d.conversations.find((c) => c.id === convId);
    const m = { id: crypto.randomUUID(), conversation_id: convId, sender_id: fromId, body, created_at: new Date().toISOString(), read_at: null };
    d.messages.push(m); c.last_message_at = m.created_at; c.last_message_preview = body; saveDb(d); window.__emit('INSERT', 'messages', m);
  };
  function channel(name) {
    const ch = { name, handlers: [], on(type, f, cb) { ch.handlers.push({ f, cb }); return ch; }, subscribe() { channels.push(ch); return ch; } };
    return ch;
  }
  function removeChannel(ch) { const i = channels.indexOf(ch); if (i >= 0) channels.splice(i, 1); window.__removedChannels = (window.__removedChannels || 0) + 1; }
  function rpc(n, a = {}) {
    (window.__rpcs ||= []).push([n, a]); window.__rpc = [n, a];
    const exec = async () => {
      if (n === 'search_listings') return { data: searchListings(a), error: null };
      const d = db(); const uid = uidNow();
      if (n === 'start_conversation') {
        if (a.other_user === uid) return { error: { message: 'cannot_message_self' } };
        if (Object.values(users()).find((x) => x.id === a.other_user)?.blocked) return { error: { message: 'user_unavailable' } };
        const [ua, ub] = [uid, a.other_user].sort();
        let c = d.conversations.find((c) => c.user_a === ua && c.user_b === ub);
        if (!c) { c = { id: crypto.randomUUID(), user_a: ua, user_b: ub, listing_id: a.p_listing, last_message_at: null, last_message_preview: null }; d.conversations.push(c); }
        else if (a.p_listing) c.listing_id = a.p_listing;
        saveDb(d); return { data: c.id, error: null };
      }
      if (n === 'my_conversations') {
        const rows = d.conversations.filter((c) => (c.user_a === uid || c.user_b === uid) && c.last_message_at).map((c) => {
          const oid = c.user_a === uid ? c.user_b : c.user_a; const o = d.profiles.find((p) => p.id === oid) || {};
          const ms = d.messages.filter((m) => m.conversation_id === c.id).sort((x, y) => (x.created_at > y.created_at ? 1 : -1));
          return { id: c.id, other_id: oid, other_name: o.display_name, other_avatar: o.avatar_url, other_blocked: false, listing_id: c.listing_id,
            listing_title: d.listings.find((l) => l.id === c.listing_id)?.title || null, last_message_at: c.last_message_at, last_message_preview: c.last_message_preview,
            last_sender_id: ms.at(-1)?.sender_id, unread: ms.filter((m) => m.sender_id !== uid && !m.read_at).length };
        }).sort((x, y) => (x.last_message_at < y.last_message_at ? 1 : -1));
        return { data: rows, error: null };
      }
      if (n === 'mark_conversation_read') {
        let k = 0; const upd = [];
        d.messages.forEach((m) => { if (m.conversation_id === a.p_conversation && m.sender_id !== uid && !m.read_at) { m.read_at = new Date().toISOString(); k++; upd.push(m); } });
        saveDb(d); setTimeout(() => upd.forEach((m) => window.__emit('UPDATE', 'messages', m)), 20); return { data: k, error: null };
      }
      if (n === 'my_unread_count') {
        const mine = d.conversations.filter((c) => c.user_a === uid || c.user_b === uid).map((c) => c.id);
        return { data: d.messages.filter((m) => mine.includes(m.conversation_id) && m.sender_id !== uid && !m.read_at).length, error: null };
      }
      if (n === 'delete_my_account') { const u = users(); const s = session(); delete u[s.user.email]; LS.set('stub_users', u); }
      if (n === 'set_my_language') { const u = users(); const e = session()?.user?.email; if (e && u[e]) { u[e].lang = a.p_lang; LS.set('stub_users', u); } }
      if (n === 'increment_listing_views') { const d = db(); const l = d.listings.find((l) => l.id === a.p_listing); if (l && l.user_id !== uidNow()) { l.views_count++; saveDb(d); } }
      return { data: null, error: null };
    };
    const b = { select: () => b, then: (res, rej) => exec().then(res, rej) };
    return b;
  }
  return { auth, from, storage, rpc, channel, removeChannel };
}
