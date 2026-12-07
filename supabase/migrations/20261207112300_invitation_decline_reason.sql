-- Einsätze bestätigen (07.12.2026): promotors give a reason for every invitation they do not take.
-- Additive and nullable, so the code that is live before this release keeps working unchanged.
alter table public.assignment_invitations
  add column if not exists decline_reason text;

alter table public.assignment_invitations
  drop constraint if exists assignment_invitations_decline_reason_length;

alter table public.assignment_invitations
  add constraint assignment_invitations_decline_reason_length
  check (decline_reason is null or char_length(decline_reason) between 1 and 1000);

comment on column public.assignment_invitations.decline_reason is
  'Reason the promotor gave for not taking this invitation (set together with status withdrawn).';
