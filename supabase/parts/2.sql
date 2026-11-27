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
     or current_setting('mogu.internal', true) = '1' then return new; end if;  -- админ, сервер, система
  if tg_op = 'INSERT' then
    new.user_id := auth.uid();
    new.status := 'active';
    new.views_count := 0;
    new.moderation_note := null;
  else
    new.user_id := old.user_id;
    new.views_count := old.views_count;
    new.moderation_note := old.moderation_note;
    -- заблокированное модератором объявление владелец разблокировать не может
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
begin
  if public.is_admin() or auth.uid() is null
     or current_setting('mogu.internal', true) = '1' then return new; end if;
  new.id := old.id;
  new.rating_avg := old.rating_avg;
  new.rating_count := old.rating_count;
  new.created_at := old.created_at;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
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

