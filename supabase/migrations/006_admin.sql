-- Этап 7: админ-панель (жалобы)
-- Применить в SQL Editor один раз. Повторный запуск безопасен.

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

revoke execute on function public.admin_list_reports(text) from anon;
revoke execute on function public.admin_resolve_report(uuid, public.report_status, text) from anon;
