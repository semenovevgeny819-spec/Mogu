-- =====================================================================
--  МОГУ — Этап 6: контакты, чат, отзывы, жалобы, фильтр слов, превью фото.
--  Данные не удаляет.
-- =====================================================================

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
alter table public.listing_images add column if not exists thumb_path text;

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

-- ---------- 7. Realtime для чата (если ещё не включён) ----------
do $$ begin
  begin alter publication supabase_realtime add table public.messages;      exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.conversations; exception when duplicate_object then null; end;
end $$;
