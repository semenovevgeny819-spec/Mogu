-- =====================================================================
--  МОГУ — Этап 4: объявления. Запускать в SQL Editor один раз. Данные не удаляет.
-- =====================================================================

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
create or replace function public.check_listing_image() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_author uuid;
begin
  select user_id into v_author from public.listings where id = new.listing_id;
  if v_author is null then raise exception 'listing_not_found'; end if;
  if not public.is_admin() and auth.uid() is not null then
    if new.storage_path not like v_author::text || '/' || new.listing_id::text || '/%'
       or new.storage_path like '%..%' then
      raise exception 'image_path_not_allowed';
    end if;
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.listing_images where listing_id = new.listing_id) >= 5 then
    raise exception 'too_many_images';
  end if;
  return new;
end $$;
drop trigger if exists listing_images_check on public.listing_images;
create trigger listing_images_check before insert or update on public.listing_images
  for each row execute function public.check_listing_image();
