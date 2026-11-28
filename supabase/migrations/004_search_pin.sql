-- =====================================================================
--  МОГУ — Этап 5: поиск, фильтры и закрепление объявлений.
--  Запускать в SQL Editor один раз. Данные не удаляет.
-- =====================================================================

-- Закрепление вверху ленты и поиска (ставит только администратор)
alter table public.listings add column if not exists pinned_until timestamptz;
create index if not exists listings_pinned_idx on public.listings (pinned_until) where pinned_until is not null;

-- Защита полей объявления: закрепление, статус «blocked», просмотры, автор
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

-- Поиск с фильтрами. Закреплённые — первыми (при сортировке «новые» и «по смыслу»).
drop function if exists public.search_listings(text, public.listing_type, int, int, boolean, boolean, numeric, numeric, text, int, int);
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
grant execute on function public.search_listings(text, public.listing_type, int, int, boolean, boolean, numeric, numeric, text, int, int, boolean) to anon, authenticated;
