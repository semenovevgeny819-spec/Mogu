-- =====================================================================
--  МОГУ / MOGU — схема базы данных (Supabase / PostgreSQL)
--  Этап 1. Запускать целиком в Supabase → SQL Editor → Run.
--  Скрипт можно запускать повторно: он удаляет и пересоздаёт объекты public.
-- =====================================================================

-- ---------- 0. Очистка (для повторного запуска) ----------------------
drop table if exists public.profile_contacts cascade;
drop table if exists public.reports        cascade;
drop table if exists public.reviews        cascade;
drop table if exists public.favorites      cascade;
drop table if exists public.messages       cascade;
drop table if exists public.conversations  cascade;
drop table if exists public.listing_images cascade;
drop table if exists public.listings       cascade;
drop table if exists public.categories     cascade;
drop table if exists public.cities         cascade;
drop table if exists public.profiles       cascade;
drop table if exists public.users          cascade;
drop type  if exists public.listing_type   cascade;
drop type  if exists public.listing_status cascade;
drop type  if exists public.price_type     cascade;
drop type  if exists public.report_status  cascade;
drop type  if exists public.user_role      cascade;
drop type  if exists public.app_lang       cascade;

create extension if not exists pgcrypto;

-- ---------- 1. Типы --------------------------------------------------
create type public.user_role      as enum ('user', 'moderator', 'admin');
create type public.app_lang       as enum ('ru', 'et');
create type public.listing_type   as enum ('offer', 'request');          -- Предлагаю / Ищу
create type public.listing_status as enum ('active', 'hidden', 'closed', 'blocked');
create type public.price_type     as enum ('fixed', 'from', 'negotiable', 'free');
create type public.report_status  as enum ('open', 'in_review', 'resolved', 'rejected');

-- ---------- 2. Таблицы -----------------------------------------------

-- Users: служебные (приватные) данные аккаунта. Пароли и подтверждение почты
-- хранит Supabase Auth (auth.users) — в эту таблицу они не попадают.
create table public.users (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null,
  role          public.user_role not null default 'user',
  is_blocked    boolean not null default false,
  blocked_reason text,
  blocked_at    timestamptz,
  language      public.app_lang not null default 'ru',
  last_seen_at  timestamptz,
  created_at    timestamptz not null default now()
);

-- Profiles: публичная карточка человека.
create table public.cities (
  id        serial primary key,
  name_ru   text not null,
  name_et   text not null,
  county_ru text,
  county_et text,
  sort_order int not null default 100
);

create table public.profiles (
  id           uuid primary key references public.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 60),
  avatar_url   text,
  city_id      int references public.cities(id) on delete set null,
  bio          text not null default '' check (char_length(bio) <= 1000),
  skills       text[] not null default '{}' check (cardinality(skills) <= 30),
  offering     text not null default '' check (char_length(offering) <= 500),  -- что предлагаю
  seeking      text not null default '' check (char_length(seeking)  <= 500),  -- что ищу
  rating_avg   numeric(3,2) not null default 0,
  rating_count int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table public.categories (
  id         serial primary key,
  slug       text not null unique,
  name_ru    text not null,
  name_et    text not null,
  icon       text not null default '•',
  sort_order int  not null default 100,
  is_active  boolean not null default true
);

create table public.listings (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  type          public.listing_type not null,
  title         text not null check (char_length(title) between 3 and 120),
  description   text not null default '' check (char_length(description) <= 5000),
  category_id   int  not null references public.categories(id),
  city_id       int  references public.cities(id) on delete set null,
  price_type    public.price_type not null default 'negotiable',
  price         numeric(10,2) check (price is null or price >= 0),   -- цена (offer) или бюджет (request)
  exchange_ok   boolean not null default false,                       -- возможен обмен
  remote_ok     boolean not null default false,                       -- можно удалённо
  deadline      date,                                                 -- сроки (для «Ищу»)
  status        public.listing_status not null default 'active',
  moderation_note text,
  views_count   int not null default 0,
  pinned_until  timestamptz,                                          -- закреплено вверху до (ставит админ)
  search        tsvector generated always as (
                  setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
                  setweight(to_tsvector('simple', coalesce(description, '')), 'B')
                ) stored,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint free_has_no_price check (price_type <> 'free' or price is null or price = 0)
);

create table public.listing_images (
  id           uuid primary key default gen_random_uuid(),
  listing_id   uuid not null references public.listings(id) on delete cascade,
  storage_path text not null,          -- путь в бакете listing-images: <user_id>/<listing_id>/<file>
  thumb_path   text,                   -- маленькая копия для карточек
  sort_order   int  not null default 0,
  created_at   timestamptz not null default now()
);

-- Диалог всегда между двумя людьми; user_a < user_b, чтобы не было дублей.
create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  user_a          uuid not null references public.profiles(id) on delete cascade,
  user_b          uuid not null references public.profiles(id) on delete cascade,
  listing_id      uuid references public.listings(id) on delete set null,
  last_message_at timestamptz,
  last_message_preview text,
  created_at      timestamptz not null default now(),
  constraint conv_order check (user_a < user_b)
);
create unique index conversations_pair_uidx on public.conversations (user_a, user_b);

create table public.messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references public.profiles(id) on delete cascade,
  body            text not null check (char_length(btrim(body)) between 1 and 4000),
  read_at         timestamptz,
  created_at      timestamptz not null default now()
);

create table public.favorites (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, listing_id)
);

create table public.reviews (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references public.profiles(id) on delete cascade,
  target_id  uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete set null,
  rating     smallint not null check (rating between 1 and 5),
  body       text not null default '' check (char_length(body) <= 2000),
  created_at timestamptz not null default now(),
  constraint no_self_review check (author_id <> target_id),
  constraint one_review_per_pair unique (author_id, target_id)
);

create table public.reports (
  id              uuid primary key default gen_random_uuid(),
  reporter_id     uuid not null references public.profiles(id) on delete cascade,
  target_user_id  uuid references public.profiles(id) on delete cascade,
  listing_id      uuid references public.listings(id) on delete cascade,
  message_id      uuid references public.messages(id) on delete set null,
  reason          text not null check (reason in ('spam','fraud','offensive','prohibited','fake','other')),
  details         text not null default '' check (char_length(details) <= 2000),
  status          public.report_status not null default 'open',
  admin_note      text,
  resolved_by     uuid references public.profiles(id) on delete set null,
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  constraint report_has_target check (target_user_id is not null or listing_id is not null)
);

-- ---------- 3. Индексы -----------------------------------------------
create index listings_search_idx    on public.listings using gin (search);
create index listings_feed_idx      on public.listings (status, created_at desc);
create index listings_filter_idx    on public.listings (category_id, city_id, type);
create index listings_user_idx      on public.listings (user_id);
create index listings_price_idx     on public.listings (price);
create index listings_pinned_idx    on public.listings (pinned_until) where pinned_until is not null;
create index listing_images_idx     on public.listing_images (listing_id, sort_order);
create index profiles_skills_idx    on public.profiles using gin (skills);
create index messages_conv_idx      on public.messages (conversation_id, created_at);
create index messages_unread_idx    on public.messages (conversation_id) where read_at is null;
create index conversations_b_idx    on public.conversations (user_b);
create index reports_status_idx     on public.reports (status, created_at desc);
create index favorites_listing_idx  on public.favorites (listing_id);

-- ---------- 4. Вспомогательные функции прав --------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users
                 where id = auth.uid() and role in ('admin','moderator') and not is_blocked);
$$;

create or replace function public.is_active_user() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid() and not is_blocked);
$$;

create or replace function public.is_blocked_user(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_blocked from public.users where id = uid), false);
$$;

-- ---------- 5. Триггеры ----------------------------------------------

-- 5.1 Новый пользователь Auth → строки в users и profiles
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  lang public.app_lang := case when new.raw_user_meta_data->>'language' = 'et' then 'et' else 'ru' end;
begin
  insert into public.users (id, email, language) values (new.id, new.email, lang);
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(nullif(new.raw_user_meta_data->>'display_name', ''),
                                split_part(new.email, '@', 1)), 60));
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5.2 updated_at
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
create trigger listings_touch before update on public.listings
  for each row execute function public.touch_updated_at();

-- 5.3 Защита полей, которые обычный пользователь менять не может
create or replace function public.guard_listing() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() or auth.uid() is null
     or current_setting('mogu.internal', true) = '1' then return new; end if;
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.status := 'active';
    new.views_count := 0;
    new.moderation_note := null;
    new.pinned_until := null;
  else
    new.user_id := old.user_id;
    new.views_count := old.views_count;
    new.moderation_note := old.moderation_note;
    new.pinned_until := old.pinned_until;
    if old.status = 'blocked' then new.status := 'blocked';
    elsif new.status = 'blocked' then new.status := old.status;
    end if;
  end if;
  return new;
end $$;
create trigger listings_guard before insert or update on public.listings
  for each row execute function public.guard_listing();

create or replace function public.guard_profile() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  allowed_prefix text := '/storage/v1/object/public/avatars/' || new.id::text || '/';
begin
  -- нормализация — для всех
  new.display_name := btrim(coalesce(new.display_name, ''));
  new.bio      := btrim(coalesce(new.bio, ''));
  new.offering := btrim(coalesce(new.offering, ''));
  new.seeking  := btrim(coalesce(new.seeking, ''));
  select coalesce(array_agg(s order by ord), '{}') into new.skills from (
    select distinct on (lower(s)) s, ord from (
      select left(btrim(x), 40) s, ord from unnest(new.skills) with ordinality u(x, ord)
    ) a where s <> '' order by lower(s), ord
  ) b;
  new.skills := new.skills[1:30];

  if tg_op = 'INSERT' or public.is_admin() or auth.uid() is null
     or current_setting('mogu.internal', true) = '1' then return new; end if;

  if char_length(new.display_name) < 1 then raise exception 'name_required'; end if;
  if new.avatar_url is not null and position(allowed_prefix in new.avatar_url) = 0 then
    raise exception 'avatar_not_allowed';
  end if;
  new.id := old.id;
  new.rating_avg := old.rating_avg;
  new.rating_count := old.rating_count;
  new.created_at := old.created_at;
  return new;
end $$;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.guard_profile();

-- 5.4 Новое сообщение → обновить диалог
create or replace function public.on_message_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.conversations
     set last_message_at = new.created_at,
         last_message_preview = left(new.body, 120)
   where id = new.conversation_id;
  return new;
end $$;
create trigger messages_after_insert after insert on public.messages
  for each row execute function public.on_message_insert();

-- 5.5 Отзыв → пересчитать рейтинг
create or replace function public.recalc_rating() returns trigger
language plpgsql security definer set search_path = public as $$
declare t uuid := coalesce(new.target_id, old.target_id);
begin
  perform set_config('mogu.internal', '1', true);
  update public.profiles p
     set rating_avg = coalesce((select round(avg(rating)::numeric, 2) from public.reviews where target_id = t), 0),
         rating_count = (select count(*) from public.reviews where target_id = t)
   where p.id = t;
  perform set_config('mogu.internal', '', true);
  return null;
end $$;
create trigger reviews_rating after insert or update or delete on public.reviews
  for each row execute function public.recalc_rating();

-- 5.6 Отзыв можно оставить только тому, с кем была переписка
create or replace function public.check_review_allowed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() or auth.uid() is null then return new; end if;
  new.author_id := auth.uid();
  if not exists (
    select 1 from public.conversations c
     where c.user_a = least(new.author_id, new.target_id)
       and c.user_b = greatest(new.author_id, new.target_id)
       and c.last_message_at is not null
  ) then
    raise exception 'review_requires_conversation';
  end if;
  return new;
end $$;
create trigger reviews_check before insert on public.reviews
  for each row execute function public.check_review_allowed();

-- 5.7 Жалоба: пользователь не может сам себе выставить статус
create or replace function public.guard_report() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() or auth.uid() is null then
    if tg_op = 'UPDATE' and new.status in ('resolved','rejected') and old.status not in ('resolved','rejected') then
      new.resolved_by := auth.uid();
      new.resolved_at := now();
    end if;
    return new;
  end if;
  new.reporter_id := auth.uid();
  new.status := 'open';
  new.admin_note := null; new.resolved_by := null; new.resolved_at := null;
  return new;
end $$;
create trigger reports_guard before insert or update on public.reports
  for each row execute function public.guard_report();

-- ---------- 6. Row Level Security ------------------------------------
alter table public.users          enable row level security;
alter table public.profiles       enable row level security;
alter table public.cities         enable row level security;
alter table public.categories     enable row level security;
alter table public.listings       enable row level security;
alter table public.listing_images enable row level security;
alter table public.conversations  enable row level security;
alter table public.messages       enable row level security;
alter table public.favorites      enable row level security;
alter table public.reviews        enable row level security;
alter table public.reports        enable row level security;

-- users: видит только сам человек и админ; менять (роль, блокировку) — только админ
create policy users_select on public.users for select
  using (id = auth.uid() or public.is_admin());
create policy users_update_admin on public.users for update
  using (public.is_admin()) with check (public.is_admin());
-- язык интерфейса пользователь меняет через функцию set_my_language()

-- profiles: публичны (кроме заблокированных), редактирует владелец
create policy profiles_select on public.profiles for select
  using (not public.is_blocked_user(id) or id = auth.uid() or public.is_admin());
create policy profiles_update_own on public.profiles for update
  using (id = auth.uid() and public.is_active_user()) with check (id = auth.uid());
create policy profiles_update_admin on public.profiles for update
  using (public.is_admin()) with check (public.is_admin());

-- справочники: читают все, меняет админ
create policy cities_select on public.cities for select using (true);
create policy cities_admin  on public.cities for all using (public.is_admin()) with check (public.is_admin());
create policy categories_select on public.categories for select using (is_active or public.is_admin());
create policy categories_admin  on public.categories for all using (public.is_admin()) with check (public.is_admin());

-- listings
create policy listings_select on public.listings for select
  using ((status = 'active' and not public.is_blocked_user(user_id))
         or user_id = auth.uid() or public.is_admin());
create policy listings_insert on public.listings for insert
  with check (user_id = auth.uid() and public.is_active_user());
create policy listings_update_own on public.listings for update
  using (user_id = auth.uid() and public.is_active_user()) with check (user_id = auth.uid());
create policy listings_update_admin on public.listings for update
  using (public.is_admin()) with check (public.is_admin());
create policy listings_delete on public.listings for delete
  using (user_id = auth.uid() or public.is_admin());

-- listing_images: видны вместе с объявлением, меняет владелец объявления
create policy images_select on public.listing_images for select
  using (exists (select 1 from public.listings l where l.id = listing_id));  -- RLS listings применяется внутри
create policy images_write on public.listing_images for all
  using (exists (select 1 from public.listings l where l.id = listing_id and l.user_id = auth.uid()) or public.is_admin())
  with check (exists (select 1 from public.listings l where l.id = listing_id and l.user_id = auth.uid()) or public.is_admin());

-- conversations: только участники (админ — для разбора жалоб)
create policy conv_select on public.conversations for select
  using (auth.uid() in (user_a, user_b) or public.is_admin());
create policy conv_insert on public.conversations for insert
  with check (auth.uid() in (user_a, user_b) and public.is_active_user()
              and not public.is_blocked_user(case when auth.uid() = user_a then user_b else user_a end));

-- messages: читают участники, пишет участник от своего имени
create policy msg_select on public.messages for select
  using (exists (select 1 from public.conversations c
                  where c.id = conversation_id and auth.uid() in (c.user_a, c.user_b))
         or public.is_admin());
create policy msg_insert on public.messages for insert
  with check (sender_id = auth.uid() and public.is_active_user()
              and exists (select 1 from public.conversations c
                           where c.id = conversation_id and auth.uid() in (c.user_a, c.user_b)
                             and not public.is_blocked_user(case when auth.uid() = c.user_a then c.user_b else c.user_a end)));
-- отметка «прочитано» — только через mark_conversation_read()

-- favorites: только свои
create policy fav_all on public.favorites for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- reviews: читают все, пишет/удаляет автор
create policy reviews_select on public.reviews for select using (true);
create policy reviews_insert on public.reviews for insert
  with check (author_id = auth.uid() and public.is_active_user());
create policy reviews_update on public.reviews for update
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy reviews_delete on public.reviews for delete
  using (author_id = auth.uid() or public.is_admin());

-- reports: подаёт любой активный пользователь, видит автор и админ, обрабатывает админ
create policy reports_insert on public.reports for insert
  with check (reporter_id = auth.uid() and public.is_active_user());
create policy reports_select on public.reports for select
  using (reporter_id = auth.uid() or public.is_admin());
create policy reports_update on public.reports for update
  using (public.is_admin()) with check (public.is_admin());

-- Права доступа к таблицам (новые проекты Supabase не выдают их автоматически).
-- Что именно видно каждому — всё равно решают политики RLS выше.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon, authenticated;
grant insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
-- Гостям (anon) — только чтение публичного; запись запрещена на уровне прав
revoke insert, update, delete on all tables in schema public from anon;

-- ---------- 7. Функции приложения (RPC) ------------------------------

-- Начать (или открыть существующий) диалог
create or replace function public.start_conversation(other_user uuid, p_listing uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); a uuid; b uuid; cid uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if me = other_user then raise exception 'cannot_message_self'; end if;
  if not public.is_active_user() then raise exception 'account_blocked'; end if;
  if public.is_blocked_user(other_user) then raise exception 'user_unavailable'; end if;
  a := least(me, other_user); b := greatest(me, other_user);
  select id into cid from public.conversations where user_a = a and user_b = b;
  if cid is null then
    insert into public.conversations (user_a, user_b, listing_id) values (a, b, p_listing)
    returning id into cid;
  elsif p_listing is not null then
    update public.conversations set listing_id = p_listing where id = cid;
  end if;
  return cid;
end $$;

-- Отметить сообщения собеседника прочитанными
create or replace function public.mark_conversation_read(p_conversation uuid)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from public.conversations
                  where id = p_conversation and auth.uid() in (user_a, user_b)) then
    raise exception 'not_a_participant';
  end if;
  update public.messages set read_at = now()
   where conversation_id = p_conversation and sender_id <> auth.uid() and read_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Количество непрочитанных (для значка уведомлений)
create or replace function public.my_unread_count()
returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.messages m
    join public.conversations c on c.id = m.conversation_id
   where auth.uid() in (c.user_a, c.user_b)
     and m.sender_id <> auth.uid() and m.read_at is null;
$$;

-- Сменить язык интерфейса
create or replace function public.set_my_language(p_lang public.app_lang)
returns void language sql security definer set search_path = public as $$
  update public.users set language = p_lang, last_seen_at = now() where id = auth.uid();
$$;

-- Счётчик просмотров
create or replace function public.increment_listing_views(p_listing uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('mogu.internal', '1', true);
  update public.listings set views_count = views_count + 1
   where id = p_listing and status = 'active' and user_id is distinct from auth.uid();
  perform set_config('mogu.internal', '', true);
end $$;

-- Запрос пользователя → tsquery по основам слов (учитывает окончания: плитка/плитки, keel/keelt)
create or replace function public.mogu_tsquery(q text) returns tsquery
language sql immutable as $$
  select case when count(*) = 0 then null
              else to_tsquery('simple', string_agg(
                     quote_literal(left(w, greatest(3, char_length(w) - 2))) || ':*', ' & '))
         end
    from regexp_split_to_table(lower(coalesce(q, '')), '[^[:alnum:]]+') w
   where char_length(w) >= 2;
$$;

-- Поиск с фильтрами (RLS listings действует — функция security invoker)
create or replace function public.search_listings(
  q            text    default null,
  p_type       public.listing_type default null,
  p_category   int     default null,
  p_city       int     default null,
  p_free_only  boolean default false,
  p_exchange   boolean default false,
  p_price_min  numeric default null,
  p_price_max  numeric default null,
  p_sort       text    default 'new',      -- new | price_asc | price_desc | relevance
  p_limit      int     default 20,
  p_offset     int     default 0,
  p_remote     boolean default false
) returns setof public.listings
language sql stable security invoker set search_path = public as $$
  select l.* from public.listings l
   where l.status = 'active'
     and (public.mogu_tsquery(q) is null
          or l.search @@ public.mogu_tsquery(q)
          or (l.type = 'offer' and exists (
                select 1 from public.profiles p
                 where p.id = l.user_id
                   and to_tsvector('simple', array_to_string(p.skills, ' ')) @@ public.mogu_tsquery(q))))
     and (p_type is null or l.type = p_type)
     and (p_category is null or l.category_id = p_category)
     and (p_city is null or l.city_id = p_city or l.remote_ok or l.city_id = 1)  -- «Вся Эстония» и удалённо — видны в любом городе
     and (not p_free_only or l.price_type = 'free')
     and (not p_exchange or l.exchange_ok)
     and (not p_remote or l.remote_ok)
     and (p_price_min is null or l.price >= p_price_min)
     and (p_price_max is null or l.price <= p_price_max or l.price_type = 'free')
   order by
     case when p_sort in ('new', 'relevance') and l.pinned_until > now() then 0 else 1 end,
     case when p_sort = 'relevance' and public.mogu_tsquery(q) is not null
          then ts_rank(l.search, public.mogu_tsquery(q)) end desc nulls last,
     case when p_sort = 'price_asc'  then coalesce(l.price, 0) end asc,
     case when p_sort = 'price_desc' then l.price end desc nulls last,
     l.created_at desc
   limit least(greatest(p_limit, 1), 50) offset greatest(p_offset, 0);
$$;

-- Админ: блокировка / разблокировка аккаунта
create or replace function public.admin_set_blocked(p_user uuid, p_blocked boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_user = auth.uid() then raise exception 'cannot_block_self'; end if;
  update public.users
     set is_blocked = p_blocked,
         blocked_reason = case when p_blocked then p_reason end,
         blocked_at = case when p_blocked then now() end
   where id = p_user;
end $$;

-- Админ: статистика активности
create or replace function public.admin_stats()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return json_build_object(
    'users_total',        (select count(*) from public.users),
    'users_blocked',      (select count(*) from public.users where is_blocked),
    'users_new_7d',       (select count(*) from public.users where created_at > now() - interval '7 days'),
    'listings_active',    (select count(*) from public.listings where status = 'active'),
    'listings_offer',     (select count(*) from public.listings where status = 'active' and type = 'offer'),
    'listings_request',   (select count(*) from public.listings where status = 'active' and type = 'request'),
    'listings_new_7d',    (select count(*) from public.listings where created_at > now() - interval '7 days'),
    'messages_7d',        (select count(*) from public.messages where created_at > now() - interval '7 days'),
    'conversations_total',(select count(*) from public.conversations),
    'reports_open',       (select count(*) from public.reports where status in ('open','in_review')),
    'by_category',        (select coalesce(json_agg(x order by x.cnt desc), '[]'::json) from (
                             select c.slug, c.name_ru, c.name_et, count(l.id) cnt
                               from public.categories c
                               left join public.listings l on l.category_id = c.id and l.status = 'active'
                              group by c.id) x),
    'by_city',            (select coalesce(json_agg(x order by x.cnt desc), '[]'::json) from (
                             select ci.name_ru, ci.name_et, count(l.id) cnt
                               from public.cities ci
                               join public.listings l on l.city_id = ci.id and l.status = 'active'
                              group by ci.id) x)
  );
end $$;

-- Админ: список жалоб с именами и статусом объявления / пользователя
create or replace function public.admin_list_reports(p_status text default null)
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  return (select coalesce(json_agg(r order by r.created_at desc), '[]'::json) from (
    select rp.id, rp.reason, rp.details, rp.status, rp.admin_note, rp.created_at,
           rp.target_user_id, rp.listing_id,
           rep.display_name as reporter_name,
           tgt.display_name as target_name,
           tu.is_blocked    as target_blocked,
           l.title          as listing_title,
           l.status         as listing_status
      from public.reports rp
      left join public.profiles rep on rep.id = rp.reporter_id
      left join public.profiles tgt on tgt.id = rp.target_user_id
      left join public.users    tu  on tu.id  = rp.target_user_id
      left join public.listings l   on l.id   = rp.listing_id
     where (p_status is null and rp.status in ('open','in_review'))
        or (p_status is not null and rp.status::text = p_status)
     order by rp.created_at desc
     limit 200) r);
end $$;

-- Админ: сменить статус жалобы и добавить заметку
create or replace function public.admin_resolve_report(p_id uuid, p_status public.report_status, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  if p_status not in ('in_review','resolved','rejected') then raise exception 'bad_status'; end if;
  update public.reports
     set status = p_status,
         admin_note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id;
  if not found then raise exception 'not_found'; end if;
end $$;

grant execute on all functions in schema public to anon, authenticated;
revoke execute on function public.admin_set_blocked(uuid, boolean, text) from anon;
revoke execute on function public.set_my_language(public.app_lang) from anon;
revoke execute on function public.my_unread_count() from anon;
revoke execute on function public.admin_stats() from anon;
revoke execute on function public.admin_list_reports(text) from anon;
revoke execute on function public.admin_resolve_report(uuid, public.report_status, text) from anon;
revoke execute on function public.start_conversation(uuid, uuid) from anon;
revoke execute on function public.mark_conversation_read(uuid) from anon;

-- ---------- 8. Хранилище файлов (Supabase Storage) -------------------
-- Бакеты: avatars и listing-images. Файл кладётся в папку <user_id>/...
insert into storage.buckets (id, name, public) values
  ('avatars', 'avatars', true), ('listing-images', 'listing-images', true)
on conflict (id) do nothing;

drop policy if exists "mogu_public_read"  on storage.objects;
drop policy if exists "mogu_owner_insert" on storage.objects;
drop policy if exists "mogu_owner_update" on storage.objects;
drop policy if exists "mogu_owner_delete" on storage.objects;

create policy "mogu_public_read" on storage.objects for select
  using (bucket_id in ('avatars', 'listing-images'));
create policy "mogu_owner_insert" on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars', 'listing-images')
              and (storage.foldername(name))[1] = auth.uid()::text
              and public.is_active_user());
create policy "mogu_owner_update" on storage.objects for update to authenticated
  using (bucket_id in ('avatars', 'listing-images') and (storage.foldername(name))[1] = auth.uid()::text);
create policy "mogu_owner_delete" on storage.objects for delete to authenticated
  using (bucket_id in ('avatars', 'listing-images')
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- Удаление своего аккаунта (GDPR): удаляет пользователя Auth,
-- а вместе с ним каскадом — профиль, объявления, фото-записи, переписку, избранное, отзывы и жалобы.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Лимиты хранилища: до 5 МБ, только картинки
update storage.buckets
   set file_size_limit = 5242880,
       allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
 where id in ('avatars', 'listing-images');

-- Цена: «бесплатно» и «договорная» — без суммы; заголовок/описание без пробелов по краям
create or replace function public.normalize_listing() returns trigger
language plpgsql as $$
begin
  new.title := btrim(regexp_replace(coalesce(new.title, ''), '\s+', ' ', 'g'));
  new.description := btrim(coalesce(new.description, ''));
  if new.price_type in ('free', 'negotiable') then new.price := null; end if;
  if new.price_type in ('fixed', 'from') and new.price is null then new.price_type := 'negotiable'; end if;
  if new.type = 'offer' then new.deadline := null; end if;
  return new;
end $$;
drop trigger if exists listings_normalize on public.listings;
create trigger listings_normalize before insert or update on public.listings
  for each row execute function public.normalize_listing();

-- Фото объявления: максимум 5, и только из папки «<автор>/<объявление>/» в хранилище



-- ---------- 1. Контакты (необязательные, видны только вошедшим) ----------
create table if not exists public.profile_contacts (
  id        uuid primary key references public.profiles(id) on delete cascade,
  phone     text check (phone is null or phone ~ '^\+?[0-9 ()-]{5,20}$'),
  whatsapp  text check (whatsapp is null or whatsapp ~ '^\+?[0-9 ()-]{5,20}$'),
  telegram  text check (telegram is null or telegram ~ '^@?[A-Za-z0-9_]{4,32}$'),
  updated_at timestamptz not null default now()
);
alter table public.profile_contacts enable row level security;
drop policy if exists contacts_select on public.profile_contacts;
drop policy if exists contacts_write on public.profile_contacts;
create policy contacts_select on public.profile_contacts for select to authenticated
  using (id = auth.uid() or public.is_admin()
         or (public.is_active_user() and not public.is_blocked_user(id)));
create policy contacts_write on public.profile_contacts for all to authenticated
  using (id = auth.uid()) with check (id = auth.uid() and public.is_active_user());
revoke all on public.profile_contacts from anon;
grant select, insert, update, delete on public.profile_contacts to authenticated;

-- ---------- 2. Фильтр запрещённых слов ----------
create or replace function public.mogu_bad_text(t text) returns boolean
language sql immutable as $$
  select coalesce(lower(t), '') ~* (
    '(порн|эскорт|проститу|интим[ -]?услуг|секс[ -]?услуг|мефедрон|амфетамин|кокаин|гашиш|'
    || 'porn|escort|prostitu|kokaiin|amfetamiin|mefedroon|heroiin|hašiš)'
  );
$$;

create or replace function public.check_listing_text() returns trigger
language plpgsql as $$
begin
  if public.mogu_bad_text(new.title) or public.mogu_bad_text(new.description) then
    raise exception 'text_not_allowed';
  end if;
  return new;
end $$;
drop trigger if exists listings_text_check on public.listings;
create trigger listings_text_check before insert or update of title, description on public.listings
  for each row execute function public.check_listing_text();

-- ---------- 3. Превью фото (маленькая копия для карточек) ----------

create or replace function public.check_listing_image() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_author uuid; v_prefix text;
begin
  select user_id into v_author from public.listings where id = new.listing_id;
  if v_author is null then raise exception 'listing_not_found'; end if;
  v_prefix := v_author::text || '/' || new.listing_id::text || '/';
  if not public.is_admin() and auth.uid() is not null and (
       new.storage_path not like v_prefix || '%' or new.storage_path like '%..%'
       or (new.thumb_path is not null and (new.thumb_path not like v_prefix || '%' or new.thumb_path like '%..%'))) then
    raise exception 'image_path_not_allowed';
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.listing_images where listing_id = new.listing_id) >= 5 then
    raise exception 'too_many_images';
  end if;
  return new;
end $$;

-- ---------- 4. Сообщения: антиспам ----------
create or replace function public.check_message_rate() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and not public.is_admin() and
     (select count(*) from public.messages where sender_id = auth.uid()
        and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'too_many_messages';
  end if;
  new.body := btrim(new.body);
  return new;
end $$;
drop trigger if exists messages_rate on public.messages;
create trigger messages_rate before insert on public.messages
  for each row execute function public.check_message_rate();

-- ---------- 5. Список моих диалогов ----------
create or replace function public.my_conversations()
returns table (id uuid, other_id uuid, other_name text, other_avatar text, other_blocked boolean,
               listing_id uuid, listing_title text, last_message_at timestamptz,
               last_message_preview text, last_sender_id uuid, unread int)
language sql stable security definer set search_path = public as $$
  select c.id, o.id, o.display_name, o.avatar_url, public.is_blocked_user(o.id),
         c.listing_id, l.title, c.last_message_at, c.last_message_preview,
         (select m.sender_id from public.messages m where m.conversation_id = c.id order by m.created_at desc limit 1),
         (select count(*)::int from public.messages m where m.conversation_id = c.id
             and m.sender_id <> auth.uid() and m.read_at is null)
    from public.conversations c
    join public.profiles o on o.id = case when c.user_a = auth.uid() then c.user_b else c.user_a end
    left join public.listings l on l.id = c.listing_id
   where auth.uid() in (c.user_a, c.user_b) and c.last_message_at is not null
   order by c.last_message_at desc;
$$;
revoke execute on function public.my_conversations() from public, anon;
grant execute on function public.my_conversations() to authenticated;

-- ---------- 6. Отзыв: проверку переписки делаем и при изменении ----------
drop trigger if exists reviews_check on public.reviews;
create trigger reviews_check before insert or update on public.reviews
  for each row execute function public.check_review_allowed();
drop trigger if exists listing_images_check on public.listing_images;
create trigger listing_images_check before insert or update on public.listing_images
  for each row execute function public.check_listing_image();

-- ---------- 9. Realtime (чат и уведомления) --------------------------
do $$ begin
  begin alter publication supabase_realtime add table public.messages;      exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.conversations; exception when duplicate_object then null; end;
end $$;

-- =====================================================================
--  Справочники: категории и города (RU / ET)
-- =====================================================================
insert into public.categories (slug, name_ru, name_et, icon, sort_order) values
  ('repair',     'Ремонт и строительство',   'Remont ja ehitus',          '🔨', 10),
  ('auto',       'Автомобили и транспорт',   'Autod ja transport',        '🚗', 20),
  ('beauty',     'Красота и здоровье',       'Ilu ja tervis',             '💆', 30),
  ('education',  'Обучение и образование',   'Õpe ja haridus',            '📚', 40),
  ('design',     'Дизайн и творчество',      'Disain ja looming',         '🎨', 50),
  ('it',         'IT и технологии',          'IT ja tehnoloogia',         '💻', 60),
  ('photo',      'Фото и видео',             'Foto ja video',             '📷', 70),
  ('home',       'Дом и быт',                'Kodu ja majapidamine',      '🏠', 80),
  ('help',       'Помощь и поддержка',       'Abi ja tugi',               '🤝', 90),
  ('jobs',       'Работа и подработка',      'Töö ja lisatöö',            '💼', 100),
  ('business',   'Бизнес и проекты',         'Äri ja projektid',          '📈', 110),
  ('sport',      'Спорт и активный отдых',   'Sport ja aktiivne puhkus',  '⚽', 120),
  ('other',      'Другое',                   'Muu',                       '✨', 999);

insert into public.cities (name_ru, name_et, county_ru, county_et, sort_order) values
  ('Вся Эстония',  'Kogu Eesti',  null, null, 0),
  ('Таллинн',      'Tallinn',     'Харьюмаа',      'Harjumaa',      1),
  ('Тарту',        'Tartu',       'Тартумаа',      'Tartumaa',      2),
  ('Нарва',        'Narva',       'Ида-Вирумаа',   'Ida-Virumaa',   3),
  ('Пярну',        'Pärnu',       'Пярнумаа',      'Pärnumaa',      4),
  ('Кохтла-Ярве',  'Kohtla-Järve','Ида-Вирумаа',   'Ida-Virumaa',   5),
  ('Йыхви',        'Jõhvi',       'Ида-Вирумаа',   'Ida-Virumaa',   6),
  ('Силламяэ',     'Sillamäe',    'Ида-Вирумаа',   'Ida-Virumaa',   7),
  ('Нарва-Йыэсуу', 'Narva-Jõesuu','Ида-Вирумаа',   'Ida-Virumaa',   8),
  ('Кивиыли',      'Kiviõli',     'Ида-Вирумаа',   'Ida-Virumaa',   9),
  ('Маарду',       'Maardu',      'Харьюмаа',      'Harjumaa',      10),
  ('Кейла',        'Keila',       'Харьюмаа',      'Harjumaa',      11),
  ('Сауэ',         'Saue',        'Харьюмаа',      'Harjumaa',      12),
  ('Вильянди',     'Viljandi',    'Вильяндимаа',   'Viljandimaa',   13),
  ('Раквере',      'Rakvere',     'Ляэне-Вирумаа', 'Lääne-Virumaa', 14),
  ('Тапа',         'Tapa',        'Ляэне-Вирумаа', 'Lääne-Virumaa', 15),
  ('Хаапсалу',     'Haapsalu',    'Ляэнемаа',      'Läänemaa',      16),
  ('Курессааре',   'Kuressaare',  'Сааремаа',      'Saaremaa',      17),
  ('Кярдла',       'Kärdla',      'Хийумаа',       'Hiiumaa',       18),
  ('Выру',         'Võru',        'Вырумаа',       'Võrumaa',       19),
  ('Валга',        'Valga',       'Валгамаа',      'Valgamaa',      20),
  ('Пылва',        'Põlva',       'Пылвамаа',      'Põlvamaa',      21),
  ('Йыгева',       'Jõgeva',      'Йыгевамаа',     'Jõgevamaa',     22),
  ('Пайде',        'Paide',       'Ярвамаа',       'Järvamaa',      23),
  ('Тюри',         'Türi',        'Ярвамаа',       'Järvamaa',      24),
  ('Рапла',        'Rapla',       'Рапламаа',      'Raplamaa',      25),
  ('Элва',         'Elva',        'Тартумаа',      'Tartumaa',      26),
  ('Отепя',        'Otepää',      'Валгамаа',      'Valgamaa',      27),
  ('Пыльтсамаа',   'Põltsamaa',   'Йыгевамаа',     'Jõgevamaa',     28);

-- Готово. Первого администратора назначить вручную (см. README, шаг 5):
-- update public.users set role = 'admin' where email = 'ВАШ_EMAIL';
