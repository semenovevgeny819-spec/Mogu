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
  p_sort       text    default 'new',     -- new | price_asc | price_desc | relevance
  p_limit      int     default 20,
  p_offset     int     default 0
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
     and (p_city is null or l.city_id = p_city)
     and (not p_free_only or l.price_type = 'free')
     and (not p_exchange or l.exchange_ok)
     and (p_price_min is null or l.price >= p_price_min)
     and (p_price_max is null or l.price <= p_price_max or l.price_type = 'free')
   order by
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

revoke execute on function public.admin_set_blocked(uuid, boolean, text) from anon;
revoke execute on function public.admin_stats() from anon;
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
