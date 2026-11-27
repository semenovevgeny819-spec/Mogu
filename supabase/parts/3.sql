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

-- Гостям (anon) — только чтение публичного; запись запрещена на уровне прав
revoke insert, update, delete on all tables in schema public from anon;

