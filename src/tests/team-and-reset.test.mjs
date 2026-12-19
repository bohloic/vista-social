import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  PLAN_LIMITS_MAP,
  TRIAL_LIMITS,
  computeEffectiveEntitlements,
  buildAccountStatusNotice,
} from '../lib/entitlements.ts';
import { countUniqueWorkspaceMembers, checkWorkspaceQuota } from '../lib/plans.ts';

const ROOT = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function createMockSupabase({ workspaceMembers = [], userProfiles = [], workspace = {}, sub = null }) {
  return {
    from(table) {
      const filters = {};
      const builder = {
        select() {
          return builder;
        },
        eq(col, val) {
          filters[col] = val;
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        maybeSingle: async () => {
          if (table === 'workspaces') {
            return { data: workspace, error: null };
          }
          if (table === 'subscriptions') {
            if (filters.status === 'active') {
              return { data: sub && sub.status === 'active' ? sub : null, error: null };
            }
            return { data: sub, error: null };
          }
          if (table === 'user_profiles') {
            const found = userProfiles.find((p) => p.id === filters.id) || null;
            return { data: found, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve, reject) {
          if (table === 'workspace_members') {
            const rows = workspaceMembers.filter((m) =>
              filters.workspace_id ? m.workspace_id === filters.workspace_id : true
            );
            return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
          }
          if (table === 'user_profiles') {
            const rows = userProfiles.filter((p) =>
              filters.workspace_id ? p.workspace_id === filters.workspace_id : true
            );
            return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

test('1. Team members inherit paid plan benefits (Starter / Pro / Agency) and never gain super_admin role', () => {
  const now = 1_700_000_000_000;
  const futureIso = new Date(now + 15 * 24 * 60 * 60 * 1000).toISOString();

  const starterEditor = computeEffectiveEntitlements({
    workspacePlan: 'starter',
    ownerUserId: 'owner-1',
    userId: 'editor-1',
    role: 'editor',
    subscriptionStatus: 'active',
    subscriptionPlan: 'starter',
    subscriptionExpiresAt: futureIso,
    nowMs: now,
  });
  assert.equal(starterEditor.effectivePlan, 'starter');
  assert.equal(starterEditor.features.studio, true);
  assert.equal(starterEditor.features.inbox, true);
  assert.equal(starterEditor.features.crm, false);
  assert.equal(starterEditor.limits.teamMembers, PLAN_LIMITS_MAP.starter.teamMembers);
  assert.equal(starterEditor.isWorkspaceOwner, false);

  const proMember = computeEffectiveEntitlements({
    workspacePlan: 'pro',
    ownerUserId: 'owner-1',
    userId: 'manager-1',
    role: 'manager',
    subscriptionStatus: 'active',
    subscriptionPlan: 'pro',
    subscriptionExpiresAt: futureIso,
    nowMs: now,
  });
  assert.equal(proMember.effectivePlan, 'pro');
  assert.equal(proMember.features.crm, true);
  assert.equal(proMember.features.listening, true);
  assert.equal(proMember.limits.teamMembers, 10);

  const notice = buildAccountStatusNotice(proMember, {
    role: 'manager',
    workspaceName: 'Agence Soleil',
  });
  assert.equal(notice.isSharedWorkspace, true);
  assert.ok(notice.description.includes('10 membres'), 'Shared workspace notice must mention team member cap');
});

test('2. Members invited to a Lifetime Free / Super-Admin workspace inherit Agency benefits without super_admin', () => {
  const member = computeEffectiveEntitlements({
    workspacePlan: 'free',
    ownerUserId: 'sa-1',
    ownerIsLifetimeFree: true,
    userId: 'editor-2',
    role: 'editor',
    isLifetimeFree: false,
  });
  assert.equal(member.effectivePlan, 'agency');
  assert.equal(member.accessTier, 'paid');
  assert.equal(member.features.crm, true);
  assert.equal(member.features.studio, true);
  assert.equal(member.limits.teamMembers, null);
  assert.equal(member.isWorkspaceOwner, false);
});

test('3. countUniqueWorkspaceMembers deduplicates union of workspace_members + user_profiles', async () => {
  const supabase = createMockSupabase({
    workspaceMembers: [
      { workspace_id: 'ws-1', user_id: 'u1' },
      { workspace_id: 'ws-1', user_id: 'u2' },
    ],
    userProfiles: [
      { id: 'u2', workspace_id: 'ws-1' },
      { id: 'u3', workspace_id: 'ws-1' },
    ],
  });

  const total = await countUniqueWorkspaceMembers(supabase, 'ws-1');
  assert.equal(total, 3);

  const excludingU3 = await countUniqueWorkspaceMembers(supabase, 'ws-1', 'u3');
  assert.equal(excludingU3, 2);
});

test('4. Team seat caps enforce strict limits per plan (Free=1, Trial=2, Starter=3, Pro=10, Agency=unlimited)', async () => {
  const futureIso = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();

  // Starter cap = 3
  const starterEnt = computeEffectiveEntitlements({
    workspacePlan: 'starter',
    ownerUserId: 'u1',
    userId: 'u1',
    role: 'admin',
    subscriptionStatus: 'active',
    subscriptionPlan: 'starter',
    subscriptionExpiresAt: futureIso,
  });
  const starterFull = createMockSupabase({
    workspaceMembers: [
      { workspace_id: 'ws-s', user_id: 'u1' },
      { workspace_id: 'ws-s', user_id: 'u2' },
      { workspace_id: 'ws-s', user_id: 'u3' },
    ],
    userProfiles: [{ id: 'u1', workspace_id: 'ws-s' }],
  });
  const starterCount = await countUniqueWorkspaceMembers(starterFull, 'ws-s');
  assert.equal(starterEnt.limits.teamMembers, 3);
  assert.equal(starterCount >= starterEnt.limits.teamMembers, true);

  // Trial cap = 2
  const trialEnt = computeEffectiveEntitlements({
    workspacePlan: 'free',
    ownerUserId: 'u1',
    userId: 'u1',
    role: 'client',
    trialStatus: 'active',
    trialEndsAt: futureIso,
  });
  const trialFull = createMockSupabase({
    workspaceMembers: [
      { workspace_id: 'ws-t', user_id: 'u1' },
      { workspace_id: 'ws-t', user_id: 'u2' },
    ],
    userProfiles: [{ id: 'u1', workspace_id: 'ws-t' }],
  });
  const trialCount = await countUniqueWorkspaceMembers(trialFull, 'ws-t');
  assert.equal(trialEnt.limits.teamMembers, TRIAL_LIMITS.teamMembers);
  assert.equal(trialCount >= trialEnt.limits.teamMembers, true);

  // Agency = unlimited (null)
  const agencyEnt = computeEffectiveEntitlements({
    workspacePlan: 'agency',
    ownerUserId: 'u1',
    userId: 'u1',
    role: 'admin',
    subscriptionStatus: 'active',
    subscriptionPlan: 'agency',
    subscriptionExpiresAt: futureIso,
  });
  assert.equal(agencyEnt.limits.teamMembers, null);

  // Free = 1
  const freeEnt = computeEffectiveEntitlements({
    workspacePlan: 'free',
    ownerUserId: 'u1',
    userId: 'u1',
    role: 'client',
  });
  assert.equal(freeEnt.limits.teamMembers, 1);

  // Structural check: checkWorkspaceQuota uses countUniqueWorkspaceMembers for team_members
  const plansSrc = readSource('src/lib/plans.ts');
  assert.ok(plansSrc.includes("if (resource === 'team_members')"), 'checkWorkspaceQuota must handle team_members via unique count');
  assert.ok(plansSrc.includes('countUniqueWorkspaceMembers(supabase, workspaceId, excludeUserId)'), 'checkWorkspaceQuota must deduplicate workspace members');
});

test('5. recordSubscriptionPayment only promotes payer/owner (not invited read-only clients) and team API returns quota', () => {
  const plansSrc = readSource('src/lib/plans.ts');
  assert.ok(!plansSrc.includes(".eq('workspace_id', workspaceId)\n      .eq('role', 'client')"), 'Must not bulk-promote all client members to admin');
  assert.ok(plansSrc.includes('promoteTargets'), 'Must restrict admin promotion to payer/owner');

  const teamSrc = readSource('src/app/api/team/members/route.ts');
  assert.ok(teamSrc.includes('quota: {'), 'GET /api/team/members must return team quota');
  assert.ok(teamSrc.includes('alreadyInWorkspace'), 'POST /api/team/members must skip quota check only if member already exists in workspace');

  const settingsSrc = readSource('src/app/settings/page.tsx');
  assert.ok(settingsSrc.includes('teamQuota'), 'Settings team tab must render teamQuota summary & cap');
  assert.ok(settingsSrc.includes('disabled={Boolean(teamQuota && !teamQuota.canInvite)}'), 'Invite button must disable when seat limit reached');
});

test('6. Password reset enforces strict 3-step OTP verification (request -> verify -> confirm) before new password input', () => {
  const apiSrc = readSource('src/app/api/auth/reset-password/route.ts');
  assert.ok(apiSrc.includes("action: z.enum(['request', 'verify', 'confirm'])"), 'API must support request, verify, confirm');
  assert.ok(apiSrc.includes('verifyResetChallenge'), 'API must verify HMAC challenge + timingSafeEqual');
  assert.ok(apiSrc.includes('session_revoked_at'), 'Password reset confirm must revoke existing sessions');
  assert.ok(apiSrc.includes('updateUserById'), 'Password reset confirm must sync Supabase Auth password');
  const jsonResponses = apiSrc.match(/NextResponse\.json\(\{[\s\S]*?\}\)/g) || [];
  for (const block of jsonResponses) {
    assert.ok(!block.includes('resetCode'), 'API must never leak resetCode in JSON response');
  }

  const loginSrc = readSource('src/app/login/page.tsx');
  assert.ok(loginSrc.includes("useState<'request' | 'verify' | 'confirm'>('request')"), 'Login modal must use 3-step reset flow');
  assert.ok(loginSrc.includes('id="reset-code"'), 'Login modal must render mandatory 6-digit code field');
  assert.ok(loginSrc.includes("hashType !== 'recovery'"), 'Login page must not treat recovery hash as OAuth login');
  assert.ok(loginSrc.includes("sp.get('reset') === '1'"), 'Login page must handle email reset link by opening verify step');
  assert.ok(loginSrc.includes("resetStep === 'verify'"), 'Login modal must gate confirm step behind verify step');

  const layoutSrc = readSource('src/app/layout.tsx');
  assert.ok(layoutSrc.includes('og:site_name" content="PulseSocial"'), 'Layout must include PulseSocial og:site_name metadata');
});

test('7. 1-click OAuth accounts without password see an alert with direct link to set a password', () => {
  const meSrc = readSource('src/app/api/auth/me/route.ts');
  assert.ok(meSrc.includes('hasPassword'), '/api/auth/me must expose hasPassword boolean');
  const meJsonBlocks = meSrc.match(/NextResponse\.json\(\{[\s\S]*?\}\);/g) || [];
  for (const block of meJsonBlocks) {
    assert.ok(!block.includes('password_hash'), '/api/auth/me must never leak password_hash');
    assert.ok(!block.includes('profile.salt'), '/api/auth/me must never leak salt');
  }

  const loginSrc = readSource('src/app/api/auth/login/route.ts');
  assert.ok(loginSrc.includes('connexion en 1 clic'), '/api/auth/login must guide 1-click OAuth users without password');

  const guardSrc = readSource('src/components/RoleGuard.tsx');
  assert.ok(guardSrc.includes('data-testid="missing-password-alert"'), 'RoleGuard must render missing-password alert');
  assert.ok(guardSrc.includes('/settings?tab=profile#set-password'), 'RoleGuard alert must link to #set-password');

  const settingsSrc = readSource('src/app/settings/page.tsx');
  assert.ok(settingsSrc.includes('id="set-password"'), 'Settings profile tab must include #set-password target');
  assert.ok(settingsSrc.includes("dispatchEvent(new Event('pulsesocial-user-updated'))"), 'Settings profile save must notify RoleGuard');
});
