import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/routeGuards';
import { recordDataAccess } from '@/lib/audit/dataAccess';
import { openPromotorAccount } from '@/lib/promotors/openAccount';
import { createSupabaseServiceClient } from '@/lib/supabase/service';
import { z } from 'zod';

const payloadSchema = z.object({
  email: z.string(), // allow free input; validate minimally below
  display_name: z.string().min(1),
  password: z.string().min(6).max(128).optional(),
  applicationId: z.string().optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => null);
  const parsed = payloadSchema.safeParse(body);
  if (!parsed.success) {
    const invalid = parsed.error.flatten().fieldErrors;
    const error = invalid.password ? 'Das Passwort muss 6 bis 128 Zeichen lang sein.'
      : invalid.display_name ? 'Bitte gib einen Namen ein.'
      : 'Ungültige Angaben für die Kontoerstellung.';
    return NextResponse.json({ error }, { status: 400 });
  }

  const email = (parsed.data.email || '').trim();
  if (!email || !email.includes('@')) {
    return NextResponse.json({ error: 'Ungültige E-Mail für Kontoerstellung' }, { status: 400 });
  }

  const svc = createSupabaseServiceClient();
  const password = parsed.data.password ?? crypto.randomUUID().slice(0, 12);

  const account = await openPromotorAccount(svc, { email, password, displayName: parsed.data.display_name });
  if (!account.ok) return NextResponse.json({ error: account.error }, { status: account.status });
  const { userId, reactivated } = account;

  if (parsed.data.applicationId) {
    // Mark application approved and copy core fields into promotor_profiles as canonical source
    const applicationId = parsed.data.applicationId;
    await svc.from('applications').update({ status: 'approved' }).eq('id', applicationId);
    const { data: appRow } = await svc
      .from('applications')
      .select('*')
      .eq('id', applicationId)
      .maybeSingle();

    // A returning promotor keeps what the new application leaves empty
    const { data: previous } = reactivated
      ? await svc.from('promotor_profiles').select('*').eq('user_id', userId).maybeSingle()
      : { data: null };

    // Upsert profile with mapped fields (field-level fallbacks; arrays preserved)
    await svc.from('promotor_profiles').upsert({
      user_id: userId,
      application_id: applicationId,
      phone: appRow?.phone || previous?.phone || null,
      address: appRow?.address || previous?.address || null,
      postal_code: appRow?.postalCode || previous?.postal_code || null,
      city: appRow?.city || previous?.city || null,
      region: appRow?.preferredRegion || previous?.region || null,
      working_days: Array.isArray(appRow?.workingDays) ? appRow?.workingDays : previous?.working_days ?? null,
      height: appRow?.height || previous?.height || null,
      clothing_size: appRow?.clothingSize || previous?.clothing_size || null,
      birth_date: appRow?.birthDate || previous?.birth_date || null,
      social_security_number: appRow?.socialSecurityNumber || previous?.social_security_number || null,
      citizenship: appRow?.citizenship || previous?.citizenship || null,
    });

    // Seed onboarding steps for the new promotor (idempotent)
    const defaultSteps = [
      { step_key: 'profile_basics', label: 'Profil vervollständigen' },
      { step_key: 'documents', label: 'Dokumente hochladen' },
      { step_key: 'first_training', label: 'Erste Schulung starten' },
      { step_key: 'bank_details', label: 'Bankdaten hinterlegen' },
    ];
    const { data: existingSteps } = await svc
      .from('onboarding_steps')
      .select('step_key')
      .eq('user_id', userId);
    const existingKeys = new Set((existingSteps || []).map((r: any) => r.step_key));
    const toInsert = defaultSteps
      .filter(s => !existingKeys.has(s.step_key))
      .map(s => ({ user_id: userId, step_key: s.step_key, label: s.label, status: 'pending' as const }));
    if (toInsert.length) {
      await svc.from('onboarding_steps').insert(toInsert as any);
    }
  }

  if (reactivated) {
    await recordDataAccess({
      actorUserId: auth.user.id,
      action: 'promotor_reactivated',
      resourceType: 'promotor_profile',
      resourceId: userId,
      subjectUserId: userId,
      metadata: { existing_records_preserved: true, from_application: Boolean(parsed.data.applicationId) },
    });
  }

  return NextResponse.json({ ok: true, user_id: userId, password, reactivated });
}


