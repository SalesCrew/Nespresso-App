import type { createSupabaseServiceClient } from '@/lib/supabase/service';

// Opens the login account for an accepted application.
//
// Deleting a promotor only sets user_profiles.deleted and bans the login, so the
// e-mail stays taken. When somebody applies again, that old account is brought
// back (same user id, so earlier visits and KPIs stay attached) instead of
// failing with "already registered". Accounts that are still in use, belong to
// an admin or have no promotor profile are never touched here.

type ServiceClient = ReturnType<typeof createSupabaseServiceClient>;
type AccountInput = { email: string; password: string; displayName: string };
type AccountResult =
  | { ok: true; userId: string; reactivated: boolean }
  | { ok: false; status: number; error: string };
type AuthFailure = { code?: string; message?: string } | null | undefined;

const USERS_PER_PAGE = 1000;
const GENERIC_ERROR = 'Das Konto konnte nicht angelegt werden. Bitte versuche es noch einmal.';

const fail = (status: number, error: string): AccountResult => ({ ok: false, status, error });

const isEmailTaken = (error: AuthFailure) =>
  error?.code === 'email_exists' || error?.code === 'user_already_exists'
  || /already been registered/i.test(error?.message || '');

function authFailure(error: AuthFailure): AccountResult {
  if (error?.code === 'weak_password') {
    return fail(400, 'Das Passwort ist zu schwach. Bitte wähle ein längeres Passwort.');
  }
  if (error?.code === 'email_address_invalid' || /validate email address/i.test(error?.message || '')) {
    return fail(400, 'Diese E-Mail-Adresse ist ungültig. Bitte prüfe die Schreibweise.');
  }
  console.error('Promotor account could not be opened:', error?.code || error?.message || 'unknown');
  return fail(500, GENERIC_ERROR);
}

async function findUserIdByEmail(svc: ServiceClient, email: string): Promise<string | null> {
  const wanted = email.toLowerCase();
  for (let page = 1; ; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) throw error;
    const hit = data.users.find((user) => (user.email || '').toLowerCase() === wanted);
    if (hit) return hit.id;
    if (data.users.length === 0) return null;
  }
}

async function reactivateDeletedPromotor(svc: ServiceClient, input: AccountInput): Promise<AccountResult> {
  let userId: string | null;
  try {
    userId = await findUserIdByEmail(svc, input.email);
  } catch (error) {
    return authFailure(error as AuthFailure);
  }
  if (!userId) return fail(409, 'Diese E-Mail ist schon vergeben, das zugehörige Konto wurde aber nicht gefunden.');

  const { data: profile, error: profileError } = await svc
    .from('user_profiles')
    .select('role, deleted, display_name')
    .eq('user_id', userId)
    .maybeSingle();
  if (profileError) return fail(500, GENERIC_ERROR);
  if (!profile) {
    return fail(409, 'Zu dieser E-Mail gibt es ein altes Konto ohne Promotor-Profil. Das muss zuerst technisch bereinigt werden.');
  }
  if (profile.role !== 'promotor') {
    return fail(409, 'Diese E-Mail gehört zu einem Admin-Konto. Bitte verwende eine andere E-Mail.');
  }
  const alreadyActive = fail(409, `Es gibt schon einen aktiven Promotor mit dieser E-Mail: ${profile.display_name || 'ohne Namen'}.`);
  if (profile.deleted !== true) return alreadyActive;

  // Claim the deleted profile first: of two parallel requests only one gets the row.
  const { data: claimed, error: claimError } = await svc
    .from('user_profiles')
    .update({ deleted: false, display_name: input.displayName, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('role', 'promotor')
    .eq('deleted', true)
    .select('user_id')
    .maybeSingle();
  if (claimError) return fail(500, GENERIC_ERROR);
  if (!claimed) return alreadyActive;

  const { error: loginError } = await svc.auth.admin.updateUserById(userId, {
    password: input.password,
    ban_duration: 'none',
    email_confirm: true,
    user_metadata: { display_name: input.displayName },
  });
  if (loginError) {
    await svc
      .from('user_profiles')
      .update({ deleted: true, display_name: profile.display_name, updated_at: new Date().toISOString() })
      .eq('user_id', userId)
      .eq('role', 'promotor');
    return authFailure(loginError);
  }
  return { ok: true, userId, reactivated: true };
}

export async function openPromotorAccount(svc: ServiceClient, input: AccountInput): Promise<AccountResult> {
  const { data, error } = await svc.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
    user_metadata: { display_name: input.displayName },
  });
  if (isEmailTaken(error)) return reactivateDeletedPromotor(svc, input);
  if (error || !data?.user) return authFailure(error);

  const userId = data.user.id;
  const { error: profileError } = await svc.from('user_profiles').insert({
    user_id: userId,
    role: 'promotor',
    display_name: input.displayName,
  });
  if (profileError) {
    // A login without a profile is invisible in the app but would block the e-mail for good.
    await svc.auth.admin.deleteUser(userId);
    console.error('Promotor profile could not be created:', profileError.message);
    return fail(500, GENERIC_ERROR);
  }
  return { ok: true, userId, reactivated: false };
}
