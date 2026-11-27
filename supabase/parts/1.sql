-- =====================================================================
--  МОГУ / MOGU — схема базы данных (Supabase / PostgreSQL)
--  Этап 1. Запускать целиком в Supabase → SQL Editor → Run.
--  Скрипт можно запускать повторно: он удаляет и пересоздаёт объекты public.
-- =====================================================================

-- ---------- 0. Очистка (для повторного запуска) ----------------------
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
create index listing_images_idx     on public.listing_images (listing_id, sort_order);
create index profiles_skills_idx    on public.profiles using gin (skills);
create index messages_conv_idx      on public.messages (conversation_id, created_at);
create index messages_unread_idx    on public.messages (conversation_id) where read_at is null;
create index conversations_b_idx    on public.conversations (user_b);
create index reports_status_idx     on public.reports (status, created_at desc);
create index favorites_listing_idx  on public.favorites (listing_id);

