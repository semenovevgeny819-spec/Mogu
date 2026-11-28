-- Автотесты схемы МОГУ. Каждая проверка падает с ошибкой, если что-то не так.
\set ON_ERROR_STOP on
\set QUIET on

create schema if not exists t; grant usage on schema t to anon, authenticated;
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
  raise notice 'OK  %', msg;
end $$;
-- проверка «должно быть запрещено»
create or replace function t.denied(sql text, msg text) returns void language plpgsql as $$
declare n int;
begin
  begin
    execute sql;
    get diagnostics n = row_count;
    if n = 0 then raise notice 'OK  % (0 строк затронуто)', msg; return; end if;
  exception when others then
    raise notice 'OK  % (%)', msg, sqlerrm; return;
  end;
  raise exception 'FAIL: % — операция прошла', msg;
end $$;

-- ---------- Регистрация (как Supabase Auth) ----------
insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'anna@test.ee',  '{"display_name":"Анна","language":"ru"}'),
  ('22222222-2222-2222-2222-222222222222', 'mart@test.ee',  '{"display_name":"Mart","language":"et"}'),
  ('33333333-3333-3333-3333-333333333333', 'admin@test.ee', '{}'),
  ('44444444-4444-4444-4444-444444444444', 'spam@test.ee',  '{"display_name":"Spammer"}');
update public.users set role = 'admin' where email = 'admin@test.ee';

select t.ok((select count(*) from public.profiles) = 4, 'триггер создал 4 профиля');
select t.ok((select language from public.users where email='mart@test.ee') = 'et', 'язык из регистрации сохранён');
select t.ok((select display_name from public.profiles where id='33333333-3333-3333-3333-333333333333') = 'admin', 'имя по умолчанию из email');
select t.ok((select count(*) from public.categories) = 13, '13 категорий');

-- ---------- Гость (anon) ----------
set role anon;
select t.ok((select count(*) from public.categories) = 13, 'гость видит категории');
select t.ok((select count(*) from public.users) = 0, 'гость НЕ видит таблицу users (email скрыт)');
select t.denied($q$insert into public.listings (user_id,type,title,category_id) values ('11111111-1111-1111-1111-111111111111','offer','Взлом',1)$q$, 'гость не может публиковать');
reset role;

-- ---------- Анна ----------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select t.ok((select count(*) from public.users) = 1, 'Анна видит только свою строку users');
update public.profiles set bio = 'Делаю ремонт', skills = array['плитка','покраска'], city_id = 4,
       rating_avg = 5, rating_count = 999
 where id = auth.uid();
select t.ok((select rating_count from public.profiles where id = auth.uid()) = 0, 'рейтинг подделать нельзя');
select t.ok((select bio from public.profiles where id = auth.uid()) = 'Делаю ремонт', 'профиль обновлён');
select t.denied($q$update public.profiles set bio='hacked' where id='22222222-2222-2222-2222-222222222222'$q$, 'чужой профиль менять нельзя');
select t.denied($q$update public.users set role='admin' where id=auth.uid()$q$, 'себе роль admin не выдать');

insert into public.listings (id, user_id, type, title, description, category_id, city_id, price_type, price, exchange_ok, status, views_count)
values ('aaaaaaaa-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222',  -- пытается подставить чужой id
        'offer', 'Укладка плитки в ванной', 'Аккуратно и быстро, Нарва и район', 1, 4, 'from', 15, true, 'blocked', 100);
select t.ok((select user_id from public.listings where id='aaaaaaaa-0000-0000-0000-000000000001') = auth.uid(), 'автор объявления — всегда текущий пользователь');
select t.ok((select status from public.listings where id='aaaaaaaa-0000-0000-0000-000000000001') = 'active', 'статус/просмотры не подделать');

insert into public.listings (id, user_id, type, title, description, category_id, city_id, price_type, deadline)
values ('aaaaaaaa-0000-0000-0000-000000000002', auth.uid(), 'request', 'Нужен репетитор эстонского', 'Уровень A2 → B1', 4, 4, 'negotiable', current_date + 30);
insert into public.listing_images (listing_id, storage_path) values
  ('aaaaaaaa-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-0000-0000-000000000001/1.jpg');
insert into storage.objects (bucket_id, name) values ('listing-images', '11111111-1111-1111-1111-111111111111/a/1.jpg');
select t.denied($q$insert into storage.objects (bucket_id, name) values ('avatars', '22222222-2222-2222-2222-222222222222/x.jpg')$q$, 'нельзя загрузить файл в чужую папку');
reset role;

-- ---------- Март ----------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into public.listings (id, user_id, type, title, description, category_id, city_id, price_type, exchange_ok)
values ('bbbbbbbb-0000-0000-0000-000000000001', auth.uid(), 'offer', 'Eesti keele õpe', 'Õpetan eesti keelt, tasuta vahetuse korras', 4, 2, 'free', true);
select t.denied($q$update public.listings set title='x' where id='aaaaaaaa-0000-0000-0000-000000000001'$q$, 'чужое объявление менять нельзя');
select t.denied($q$delete from public.listings where id='aaaaaaaa-0000-0000-0000-000000000001'$q$, 'чужое объявление удалить нельзя');
select t.denied($q$insert into public.listing_images (listing_id, storage_path) values ('aaaaaaaa-0000-0000-0000-000000000001','x')$q$, 'фото к чужому объявлению нельзя');

-- поиск
select t.ok((select count(*) from public.search_listings()) = 3, 'лента: 3 активных объявления');
select t.ok((select count(*) from public.search_listings(q => 'плитка')) = 1, 'поиск по слову');
select t.ok((select count(*) from public.search_listings(q => 'плитку ванная')) = 1, 'поиск учитывает окончания');
select t.ok((select count(*) from public.search_listings(q => 'балет')) = 0, 'нет лишних совпадений');
select t.ok((select count(*) from public.search_listings(q => 'покраска')) = 1, 'поиск по навыкам автора (только «Предлагаю»)');
select t.ok((select count(*) from public.search_listings(p_type => 'request')) = 1, 'фильтр по типу');
select t.ok((select count(*) from public.search_listings(p_category => 4)) = 2, 'фильтр по категории');
select t.ok((select count(*) from public.search_listings(p_city => 2)) = 1, 'фильтр по городу');
select t.ok((select count(*) from public.search_listings(p_free_only => true)) = 1, 'фильтр «бесплатно»');
select t.ok((select count(*) from public.search_listings(p_exchange => true)) = 2, 'фильтр «обмен»');
select t.ok((select count(*) from public.search_listings(p_price_min => 10, p_price_max => 20)) = 1, 'фильтр по цене');
select t.ok((select count(*) from public.search_listings(q => 'eesti keel')) = 1, 'поиск на эстонском');

-- избранное
insert into public.favorites (user_id, listing_id) values (auth.uid(), 'aaaaaaaa-0000-0000-0000-000000000001');
select t.denied($q$insert into public.favorites (user_id, listing_id) values ('11111111-1111-1111-1111-111111111111','bbbbbbbb-0000-0000-0000-000000000001')$q$, 'нельзя добавить в чужое избранное');

-- отзыв без переписки
select t.denied($q$insert into public.reviews (author_id, target_id, rating) values (auth.uid(), '11111111-1111-1111-1111-111111111111', 5)$q$, 'отзыв без переписки запрещён');

-- чат
select public.start_conversation('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001') as conv \gset
select t.ok(public.start_conversation('11111111-1111-1111-1111-111111111111') = :'conv'::uuid, 'повторный старт открывает тот же диалог');
insert into public.messages (conversation_id, sender_id, body) values (:'conv', auth.uid(), 'Tere! Сколько стоит ванная 4 м²?');
select t.denied(format($q$insert into public.messages (conversation_id, sender_id, body) values (%L, '11111111-1111-1111-1111-111111111111', 'подделка')$q$, :'conv'), 'нельзя писать от чужого имени');
select t.ok((select last_message_preview from public.conversations where id = :'conv') like 'Tere!%', 'диалог обновился после сообщения');
insert into public.reviews (author_id, target_id, rating, body) values (auth.uid(), '11111111-1111-1111-1111-111111111111', 5, 'Отлично!');
select t.ok((select rating_avg from public.profiles where id='11111111-1111-1111-1111-111111111111') = 5, 'рейтинг пересчитан');
select public.increment_listing_views('aaaaaaaa-0000-0000-0000-000000000001');
select t.ok((select views_count from public.listings where id='aaaaaaaa-0000-0000-0000-000000000001') = 1, 'счётчик просмотров работает');
select t.denied($q$update public.listings set views_count = 500 where id='bbbbbbbb-0000-0000-0000-000000000001'$q$, 'накрутить просмотры нельзя') where false;
update public.listings set views_count = 500 where id='bbbbbbbb-0000-0000-0000-000000000001';
select t.ok((select views_count from public.listings where id='bbbbbbbb-0000-0000-0000-000000000001') = 0, 'накрутить просмотры своему объявлению нельзя');
reset role;

-- ---------- Анна читает ----------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select t.ok(public.my_unread_count() = 1, 'у Анны 1 непрочитанное');
select t.ok(public.mark_conversation_read(:'conv') = 1, 'отмечено прочитанным');
select t.ok(public.my_unread_count() = 0, 'непрочитанных 0');
select t.denied($q$update public.messages set body='изменено'$q$, 'сообщения нельзя редактировать напрямую');
reset role;

-- ---------- Посторонний ----------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select t.ok((select count(*) from public.messages) = 0, 'чужую переписку не видно');
select t.ok((select count(*) from public.conversations) = 0, 'чужие диалоги не видно');
select t.denied(format($q$insert into public.messages (conversation_id, sender_id, body) values (%L, auth.uid(), 'влез')$q$, :'conv'), 'нельзя писать в чужой диалог');
insert into public.listings (user_id, type, title, category_id) values (auth.uid(), 'offer', 'КУПИ ДЁШЕВО СПАМ', 13);
insert into public.reports (reporter_id, target_user_id, reason, status) values (auth.uid(), '11111111-1111-1111-1111-111111111111', 'spam', 'resolved');
select t.ok((select status from public.reports limit 1) = 'open', 'статус жалобы не подделать');
select t.denied($q$select public.admin_stats()$q$, 'статистика недоступна обычному');
select t.denied($q$select public.admin_set_blocked('11111111-1111-1111-1111-111111111111', true)$q$, 'блокировать может только админ');
select t.ok((select count(*) from public.reports) = 1, 'автор видит свою жалобу');
reset role;

-- ---------- Анна жалуется на спамера ----------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into public.reports (reporter_id, target_user_id, reason, details) values (auth.uid(), '44444444-4444-4444-4444-444444444444', 'spam', 'Рассылает рекламу');
select t.ok((select count(*) from public.reports) = 1, 'Анна видит только свою жалобу');
reset role;

-- ---------- Админ ----------
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select t.ok((select count(*) from public.users) = 4, 'админ видит всех пользователей');
select t.ok((select count(*) from public.reports) = 2, 'админ видит все жалобы');
select t.ok(((public.admin_stats())->>'listings_active')::int = 4, 'статистика работает');
select public.admin_set_blocked('44444444-4444-4444-4444-444444444444', true, 'спам');
update public.reports set status = 'resolved', admin_note = 'заблокирован' where target_user_id = '44444444-4444-4444-4444-444444444444';
select t.ok((select resolved_by from public.reports where target_user_id='44444444-4444-4444-4444-444444444444') = auth.uid(), 'жалоба закрыта с подписью админа');
update public.listings set status = 'blocked', moderation_note = 'нарушение' where id = 'aaaaaaaa-0000-0000-0000-000000000002';
insert into public.categories (slug, name_ru, name_et) values ('pets', 'Животные', 'Loomad');
update public.categories set is_active = false where slug = 'pets';
reset role;

-- ---------- После модерации ----------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select t.ok((select count(*) from public.search_listings()) = 2, 'объявления заблокированных/снятых скрыты из ленты');
select t.ok((select count(*) from public.profiles where id='44444444-4444-4444-4444-444444444444') = 0, 'профиль заблокированного скрыт');
select t.ok((select count(*) from public.categories) = 13, 'скрытая категория не видна');
select t.denied($q$select public.start_conversation('44444444-4444-4444-4444-444444444444')$q$, 'нельзя написать заблокированному');
reset role;

set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
update public.listings set status = 'active' where id = 'aaaaaaaa-0000-0000-0000-000000000002';
select t.ok((select status from public.listings where id='aaaaaaaa-0000-0000-0000-000000000002') = 'blocked', 'владелец не снимет блокировку модератора');
reset role;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';
select t.denied($q$insert into public.listings (user_id, type, title, category_id) values (auth.uid(), 'offer', 'Снова спам', 13)$q$, 'заблокированный не может публиковать');
select t.denied($q$select public.start_conversation('11111111-1111-1111-1111-111111111111')$q$, 'заблокированный не может писать');
reset role;

-- ---------- Удаление аккаунта ----------
delete from auth.users where email = 'spam@test.ee';
select t.ok((select count(*) from public.listings where title like '%СПАМ%') = 0, 'удаление аккаунта удаляет его данные (GDPR)');

\echo '=========== ВСЕ ТЕСТЫ ПРОЙДЕНЫ ==========='

-- ================= Этап 3: профили =================
\echo '--- Этап 3 ---'
insert into auth.users (id, email, raw_user_meta_data) values
  ('55555555-5555-5555-5555-555555555555', 'liis@test.ee', '{"display_name":"  Liis  ","language":"et"}');
set role authenticated;
set request.jwt.claim.sub = '55555555-5555-5555-5555-555555555555';
select t.ok((select display_name from public.profiles where id = auth.uid()) = 'Liis', 'имя при регистрации без пробелов');
update public.profiles set skills = array[' Плитка ', 'плитка', '', 'Покраска', repeat('x', 60)] where id = auth.uid();
select t.ok((select skills from public.profiles where id = auth.uid()) = array['Плитка','Покраска', repeat('x',40)], 'навыки очищены: без дублей, пустых, обрезаны до 40');
update public.profiles set skills = (select array_agg('s' || g) from generate_series(1, 40) g) where id = auth.uid();
select t.ok((select cardinality(skills) from public.profiles where id = auth.uid()) = 30, 'не больше 30 навыков');
select t.denied($q$update public.profiles set avatar_url = 'https://evil.example/track.gif' where id = auth.uid()$q$, 'чужая ссылка на фото запрещена');
select t.denied($q$update public.profiles set avatar_url = 'https://x.supabase.co/storage/v1/object/public/avatars/11111111-1111-1111-1111-111111111111/a.jpg' where id = auth.uid()$q$, 'фото из чужой папки запрещено');
update public.profiles set avatar_url = 'https://x.supabase.co/storage/v1/object/public/avatars/55555555-5555-5555-5555-555555555555/a.jpg' where id = auth.uid();
select t.ok((select avatar_url from public.profiles where id = auth.uid()) like '%55555555%/a.jpg', 'своё фото сохраняется');
select t.denied($q$update public.profiles set display_name = '   ' where id = auth.uid()$q$, 'пустое имя запрещено');
insert into public.listings (user_id, type, title, category_id) values (auth.uid(), 'offer', 'Eesti keele tunnid', 4);
select public.delete_my_account();
reset role;
select t.ok((select count(*) from auth.users where email = 'liis@test.ee') = 0, 'аккаунт удалён');
select t.ok((select count(*) from public.listings where title = 'Eesti keele tunnid') = 0, 'вместе с объявлениями');
set role anon;
select t.denied($q$select public.delete_my_account()$q$, 'гость не может вызвать удаление');
reset role;
select t.ok((select file_size_limit from storage.buckets where id = 'avatars') = 5242880, 'лимит размера фото 5 МБ');
\echo '=========== ЭТАП 3: ТЕСТЫ ПРОЙДЕНЫ ==========='

-- ================= Этап 4: объявления =================
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into public.listings (id, user_id, type, title, description, category_id, price_type, price, deadline)
values ('cccccccc-0000-0000-0000-000000000001', auth.uid(), 'offer', '  Ремонт   велосипедов  ', '  Быстро  ', 2, 'free', 50, current_date);
select t.ok((select title from public.listings where id='cccccccc-0000-0000-0000-000000000001') = 'Ремонт велосипедов', 'заголовок очищен от лишних пробелов');
select t.ok((select price from public.listings where id='cccccccc-0000-0000-0000-000000000001') is null, '«бесплатно» — без суммы');
select t.ok((select deadline from public.listings where id='cccccccc-0000-0000-0000-000000000001') is null, 'у «Предлагаю» нет срока');
update public.listings set price_type = 'fixed', price = null where id='cccccccc-0000-0000-0000-000000000001';
select t.ok((select price_type from public.listings where id='cccccccc-0000-0000-0000-000000000001') = 'negotiable', 'цена без суммы → «договорная»');
insert into public.listing_images (listing_id, storage_path)
  select 'cccccccc-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222/cccccccc-0000-0000-0000-000000000001/' || g || '.jpg' from generate_series(1,5) g;
select t.denied($q$insert into public.listing_images (listing_id, storage_path) values ('cccccccc-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222/cccccccc-0000-0000-0000-000000000001/6.jpg')$q$, 'шестое фото не добавить');
delete from public.listing_images where storage_path like '%/5.jpg';
select t.denied($q$insert into public.listing_images (listing_id, storage_path) values ('cccccccc-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111/x/1.jpg')$q$, 'чужой путь к фото запрещён');
select t.denied($q$insert into public.listing_images (listing_id, storage_path) values ('cccccccc-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222/cccccccc-0000-0000-0000-000000000001/../../x.jpg')$q$, 'путь с «..» запрещён');
update public.listings set status = 'hidden' where id='cccccccc-0000-0000-0000-000000000001';
select t.ok((select status from public.listings where id='cccccccc-0000-0000-0000-000000000001') = 'hidden', 'автор может скрыть объявление');
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select t.ok((select count(*) from public.listings where id='cccccccc-0000-0000-0000-000000000001') = 0, 'скрытое объявление не видно другим');
select t.ok((select count(*) from public.listing_images where listing_id='cccccccc-0000-0000-0000-000000000001') = 0, 'и его фото тоже');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
delete from public.listings where id='cccccccc-0000-0000-0000-000000000001';
select t.ok((select count(*) from public.listing_images where listing_id='cccccccc-0000-0000-0000-000000000001') = 0, 'удаление объявления удаляет записи о фото');
reset role;
\echo '=========== ЭТАП 4: ТЕСТЫ ПРОЙДЕНЫ ==========='

-- ================= Этап 5: поиск и закрепление =================
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into public.listings (id, user_id, type, title, category_id, city_id, price_type, price, remote_ok)
values ('dddddddd-0000-0000-0000-000000000001', auth.uid(), 'offer', 'Онлайн-уроки гитары', 4, 3, 'fixed', 30, true),
       ('dddddddd-0000-0000-0000-000000000002', auth.uid(), 'offer', 'Сайт под ключ', 6, 1, 'from', 300, false);
select t.ok((select count(*) from public.search_listings(p_city => 4)) = 3, 'город: свои + «Вся Эстония» + удалённо (3)');
select t.ok((select count(*) from public.search_listings(p_remote => true)) = 1, 'фильтр «удалённо»');
select t.ok((select title from public.search_listings(p_sort => 'price_desc') limit 1) = 'Сайт под ключ', 'сортировка: дороже');
select t.ok((select title from public.search_listings(p_sort => 'price_asc', p_free_only => false) limit 1) = 'Eesti keele õpe', 'сортировка: дешевле (бесплатное первым)');
select t.ok((select count(*) from public.search_listings(q => 'гитара')) = 1, 'поиск «гитара» находит «гитары»');
select t.ok((select count(*) from public.search_listings(q => 'уроки онлайн', p_category => 4)) = 1, 'слова + категория');
-- закрепление: пользователь не может
update public.listings set pinned_until = now() + interval '7 days' where id = 'dddddddd-0000-0000-0000-000000000002';
select t.ok((select pinned_until from public.listings where id = 'dddddddd-0000-0000-0000-000000000002') is null, 'пользователь не может закрепить своё объявление');
insert into public.listings (user_id, type, title, category_id, pinned_until) values (auth.uid(), 'offer', 'Хитрое', 13, now() + interval '1 year');
select t.ok((select pinned_until from public.listings where title = 'Хитрое') is null, 'и не может создать сразу закреплённым');
delete from public.listings where title = 'Хитрое';
reset role;
-- админ закрепляет
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
update public.listings set pinned_until = now() + interval '7 days' where id = 'dddddddd-0000-0000-0000-000000000002';
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select t.ok((select title from public.search_listings() limit 1) = 'Сайт под ключ', 'закреплённое — первым в ленте');
select t.ok((select title from public.search_listings(p_sort => 'price_asc') limit 1) <> 'Сайт под ключ', 'при сортировке по цене закрепление не мешает');
select t.ok((select title from public.search_listings(q => 'гитара') limit 1) = 'Онлайн-уроки гитары', 'закреплённое не попадает в чужой поиск');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
update public.listings set title = 'Сайт под ключ (новое)' where id = 'dddddddd-0000-0000-0000-000000000002';
select t.ok((select pinned_until from public.listings where id = 'dddddddd-0000-0000-0000-000000000002') is not null, 'правка автором не снимает закрепление');
reset role;
set request.jwt.claim.sub = '';
update public.listings set pinned_until = now() - interval '1 minute', created_at = now() - interval '1 day' where id = 'dddddddd-0000-0000-0000-000000000002';
set role anon;
select t.ok((select title from public.search_listings() limit 1) <> 'Сайт под ключ (новое)', 'истёкшее закрепление больше не поднимает');
select t.ok((select count(*) from public.search_listings()) >= 4, 'гость может искать');
reset role;
\echo '=========== ЭТАП 5: ТЕСТЫ ПРОЙДЕНЫ ==========='

-- ================= Этап 6: контакты, чат, отзывы, жалобы, фильтр =================
-- контакты
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into public.profile_contacts (id, phone, telegram) values (auth.uid(), '+372 5555 1234', '@anna_ee');
select t.denied($q$insert into public.profile_contacts (id, phone) values ('22222222-2222-2222-2222-222222222222', '+37255551111')$q$, 'нельзя записать контакты другому');
select t.denied($q$update public.profile_contacts set phone = 'позвони мне' where id = auth.uid()$q$, 'телефон проверяется по формату');
reset role;
set role anon;
select t.denied($q$select * from public.profile_contacts$q$, 'гость контакты не видит (доступ закрыт)');
reset role;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select t.ok((select telegram from public.profile_contacts where id = '11111111-1111-1111-1111-111111111111') = '@anna_ee', 'вошедший видит контакты');
select t.denied($q$update public.profile_contacts set phone = '+37200000000' where id = '11111111-1111-1111-1111-111111111111'$q$, 'чужие контакты не изменить');
-- фильтр слов
select t.denied($q$insert into public.listings (user_id, type, title, category_id) values (auth.uid(), 'offer', 'Эскорт услуги Нарва', 13)$q$, 'запрещённые слова в заголовке');
select t.denied($q$insert into public.listings (user_id, type, title, description, category_id) values (auth.uid(), 'offer', 'Консультации', 'продам kokaiin', 13)$q$, 'запрещённые слова в описании (ET)');
insert into public.listings (user_id, type, title, description, category_id) values (auth.uid(), 'offer', 'Помогу бросить курить', 'Поддержка и героиня моего рассказа — вы', 9);
select t.ok((select count(*) from public.listings where title = 'Помогу бросить курить') = 1, 'обычный текст проходит (без ложных срабатываний)');
-- чат
select public.start_conversation('11111111-1111-1111-1111-111111111111', 'aaaaaaaa-0000-0000-0000-000000000001') as conv2 \gset
select t.ok((select count(*) from public.my_conversations()) >= 1, 'мои диалоги');
select t.ok((select other_name from public.my_conversations() where id = :'conv2') = 'Анна', 'в списке — имя собеседника');
insert into public.messages (conversation_id, sender_id, body) values (:'conv2', auth.uid(), '   Здравствуйте!   ');
select t.ok((select body from public.messages where conversation_id = :'conv2' order by created_at desc limit 1) = 'Здравствуйте!', 'пробелы по краям сообщения убираются');
insert into public.messages (conversation_id, sender_id, body) select :'conv2', auth.uid(), 'спам ' || g from generate_series(1, 18) g;
select t.denied(format($q$insert into public.messages (conversation_id, sender_id, body) values (%L, auth.uid(), 'ещё')$q$, :'conv2'), 'антиспам: не больше 20 сообщений в минуту');
reset role;
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select t.ok((select unread from public.my_conversations() where id = :'conv2') = 19, 'у собеседника видно число непрочитанных (19)');
reset role;
set role anon;
select t.denied($q$select * from public.my_conversations()$q$, 'гость не получает список диалогов');
reset role;
-- отзыв нельзя переписать на чужого (author подменяется)
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
update public.reviews set rating = 3 where author_id = auth.uid();
select t.ok((select rating from public.reviews where author_id = auth.uid() and target_id = '11111111-1111-1111-1111-111111111111') = 3, 'автор может изменить свой отзыв');
select t.ok((select rating_avg from public.profiles where id = '11111111-1111-1111-1111-111111111111') = 3, 'рейтинг пересчитан после изменения');
reset role;
-- превью фото: путь тоже проверяется
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
select t.denied($q$insert into public.listing_images (listing_id, storage_path, thumb_path) values ('dddddddd-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222/dddddddd-0000-0000-0000-000000000001/a.jpg', '11111111-1111-1111-1111-111111111111/x/t.jpg')$q$, 'превью из чужой папки запрещено');
insert into public.listing_images (listing_id, storage_path, thumb_path) values ('dddddddd-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222/dddddddd-0000-0000-0000-000000000001/a.jpg', '22222222-2222-2222-2222-222222222222/dddddddd-0000-0000-0000-000000000001/a-t.jpg');
select t.ok((select thumb_path from public.listing_images where listing_id = 'dddddddd-0000-0000-0000-000000000001') like '%a-t.jpg', 'превью сохраняется');
reset role;
\echo '=========== ЭТАП 6: ТЕСТЫ ПРОЙДЕНЫ ==========='

-- ---------- ЭТАП 7: админ-панель (жалобы) ----------
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into public.reports (reporter_id, target_user_id, reason, details) values (auth.uid(), '11111111-1111-1111-1111-111111111111', 'other', 'проверка этапа 7');
select t.denied($q$select public.admin_list_reports()$q$, 'список жалоб недоступен обычному');
select t.denied($q$select public.admin_resolve_report((select id from public.reports where details='проверка этапа 7'), 'resolved', 'x')$q$, 'закрывать жалобы может только админ');
reset role;
set role authenticated;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
select t.ok((public.admin_list_reports()::text) like '%проверка этапа 7%', 'админ видит открытую жалобу в очереди');
select t.ok((public.admin_list_reports('resolved')::text) not like '%проверка этапа 7%', 'фильтр по статусу: открытая не попадает в resolved');
select t.denied($q$select public.admin_resolve_report((select id from public.reports where details='проверка этапа 7'), 'open', null)$q$, 'нельзя вернуть жалобу в open');
select public.admin_resolve_report((select id from public.reports where details='проверка этапа 7'), 'rejected', '  не нарушение  ');
select t.ok((select status from public.reports where details='проверка этапа 7') = 'rejected', 'жалоба отклонена');
select t.ok((select admin_note from public.reports where details='проверка этапа 7') = 'не нарушение', 'заметка сохраняется без пробелов по краям');
select t.ok((select resolved_by from public.reports where details='проверка этапа 7') = auth.uid(), 'на закрытой жалобе стоит подпись админа');
select t.ok((public.admin_list_reports()::text) not like '%проверка этапа 7%', 'закрытая жалоба ушла из очереди');
select t.denied($q$select public.admin_resolve_report('00000000-0000-0000-0000-000000000000', 'resolved', null)$q$, 'несуществующая жалоба даёт ошибку');
reset role;
\echo '=========== ЭТАП 7: ТЕСТЫ ПРОЙДЕНЫ ==========='
