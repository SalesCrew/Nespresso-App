-- One lead promotor per Einsatz, enforced in the database.
--
-- Every writer (Rückmeldungen confirm, Einsatz detail, Perfect Match
-- "Zuweisen", bulk assign, Excel imports) goes through assignment_participants.
-- A second lead row for the same assignment is refused with SQLSTATE 23505 and
-- the message 'assignment_already_has_lead'. Replacing a lead means deleting the
-- old lead row first (the choose endpoint and the import do that).
--
-- Concurrent writes for the same assignment are serialised with a transaction
-- advisory lock, so two simultaneous confirmations cannot both pass the check.
--
-- Existing rows are not validated or changed: two past Einsätze (28.07.2026 and
-- 31.10.2026) still have two lead rows and stay as they are until an admin
-- decides which one is right.

create or replace function public.enforce_single_lead_participant()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.role is distinct from 'lead' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('assignment-lead:' || new.assignment_id::text, 0));

  if exists (
    select 1
    from public.assignment_participants ap
    where ap.assignment_id = new.assignment_id
      and ap.role = 'lead'
      and ap.user_id <> new.user_id
  ) then
    raise exception using
      errcode = '23505',
      message = 'assignment_already_has_lead',
      detail = format('Einsatz %s hat bereits einen Lead-Promotor.', new.assignment_id);
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_single_lead_participant() from public, anon, authenticated;

drop trigger if exists trg_single_lead_participant on public.assignment_participants;
create trigger trg_single_lead_participant
  before insert or update of assignment_id, user_id, role
  on public.assignment_participants
  for each row
  execute function public.enforce_single_lead_participant();

comment on function public.enforce_single_lead_participant() is
  'Refuses a second lead participant per assignment (SQLSTATE 23505, assignment_already_has_lead).';
