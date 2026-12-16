-- Admin Einsatzplan: load the list in date ranges. With the whole of 2027
-- imported the single snapshot is ~3.2 MB and grows with every finished
-- Einsatz; a Vercel function response may be at most 4.5 MB. The client now
-- asks admin_einsatzplan_ranges() for boundaries (every p_rows-th start_ts)
-- and loads each range with admin_einsatzplan_snapshot(.., p_from, p_to, false)
-- in parallel. Calling the snapshot with only p_include_assignments still
-- returns everything (older browser tabs keep working).
-- Same columns as 20261216110000; still read-only, invoker rights and callable
-- only by the service role.
drop function if exists public.admin_einsatzplan_snapshot(boolean);

create or replace function public.admin_einsatzplan_snapshot(
  p_include_assignments boolean default true,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_include_invites boolean default true
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'assignments', case when p_include_assignments then coalesce((
      select jsonb_agg(jsonb_strip_nulls(to_jsonb(x)) order by x.start_ts, x.id)
      from (
        select a.id, a.type, a.location_text, a.city, a.postal_code, a.region, a.start_ts, a.end_ts,
               a.status, a.special_status, a.notes, a.buddy_name, a.buddy_user_id, a.matched_market_id,
               a.import_promotor_name_raw,
               lp.user_id as lead_user_id, lprof.display_name as lead_name, bprof.display_name as buddy_display_name,
               t.status as tracking_status,
               t.actual_start_time as tracking_actual_start_time,
               t.actual_end_time as tracking_actual_end_time,
               t.notes as tracking_notes,
               t.early_start_reason as tracking_early_start_reason,
               t.minutes_early_start as tracking_minutes_early_start,
               t.early_end_reason as tracking_early_end_reason,
               t.minutes_early_end as tracking_minutes_early_end,
               t.foto_maschine_url as tracking_foto_maschine_url,
               t.foto_kapsellade_url as tracking_foto_kapsellade_url,
               t.foto_pos_gesamt_url as tracking_foto_pos_gesamt_url,
               t.foto_extra_url as tracking_foto_extra_url
        from public.assignments a
        left join lateral (
          select p.user_id from public.assignment_participants p
          where p.assignment_id = a.id and p.role = 'lead'
          order by p.chosen_at desc nulls last, p.user_id
          limit 1
        ) lp on true
        left join public.user_profiles lprof on lprof.user_id = lp.user_id
        left join public.user_profiles bprof on bprof.user_id = a.buddy_user_id
        left join public.assignment_tracking t on t.assignment_id = a.id and t.user_id = lp.user_id
        where (p_from is null or a.start_ts >= p_from)
          and (p_to is null or a.start_ts < p_to)
      ) x
    ), '[]'::jsonb) else null end,
    'invites', case when p_include_invites then coalesce((
      select jsonb_agg(jsonb_build_object(
        'a', i.assignment_id,
        's', i.status,
        'n', coalesce(up.display_name, 'Unbekannt'),
        'r', i.decline_reason
      ))
      from public.assignment_invitations i
      left join public.user_profiles up on up.user_id = i.user_id
    ), '[]'::jsonb) else null end
  );
$$;

revoke all on function public.admin_einsatzplan_snapshot(boolean, timestamptz, timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.admin_einsatzplan_snapshot(boolean, timestamptz, timestamptz, boolean) to service_role;

-- Range boundaries: the start_ts of every p_rows-th Einsatz (ordered by
-- start_ts, id). The client loads [-inf, b1), [b1, b2), ..., [bn, +inf), so a
-- row inserted between the two calls still lands in exactly one range.
create or replace function public.admin_einsatzplan_ranges(p_rows integer default 1500)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(jsonb_agg(b order by b), '[]'::jsonb)
  from (
    select distinct start_ts as b
    from (
      select start_ts, row_number() over (order by start_ts, id) as rn
      from public.assignments
    ) x
    where rn > 1 and (rn - 1) % greatest(coalesce(p_rows, 1500), 200) = 0
  ) y;
$$;

revoke all on function public.admin_einsatzplan_ranges(integer) from public, anon, authenticated;
grant execute on function public.admin_einsatzplan_ranges(integer) to service_role;
