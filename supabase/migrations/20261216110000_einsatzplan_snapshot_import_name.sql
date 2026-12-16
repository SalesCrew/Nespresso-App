-- Admin Einsatzplan: also return the promotor name from the Excel import
-- (assignments.import_promotor_name_raw) so Einsätze that were pre-assigned in
-- the plan but not linked to a promotor yet show that name in the list.
-- Same function as 20261211130000 plus that one column; still read-only,
-- invoker rights and callable only by the service role.
create or replace function public.admin_einsatzplan_snapshot(p_include_assignments boolean default true)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'assignments', case when p_include_assignments then coalesce((
      select jsonb_agg(jsonb_strip_nulls(to_jsonb(x)) order by x.start_ts)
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
      ) x
    ), '[]'::jsonb) else null end,
    'invites', coalesce((
      select jsonb_agg(jsonb_build_object(
        'a', i.assignment_id,
        's', i.status,
        'n', coalesce(up.display_name, 'Unbekannt'),
        'r', i.decline_reason
      ))
      from public.assignment_invitations i
      left join public.user_profiles up on up.user_id = i.user_id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.admin_einsatzplan_snapshot(boolean) from public, anon, authenticated;
grant execute on function public.admin_einsatzplan_snapshot(boolean) to service_role;

comment on function public.admin_einsatzplan_snapshot(boolean) is 'Admin Einsatzplan list in one call (service role only; the API route checks the admin role).';
