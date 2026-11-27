-- =====================================================================
--  МОГУ — Этап 3: профили. Запускать в SQL Editor один раз.
--  Данные не удаляет.
-- =====================================================================

-- Защита и нормализация профиля:
--  • рейтинг, id и дату создания пользователь не меняет;
--  • навыки: без пробелов по краям, без пустых и повторов, до 40 символов, максимум 30;
--  • фото профиля — только из своей папки в хранилище avatars.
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

drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before insert or update on public.profiles
  for each row execute function public.guard_profile();
