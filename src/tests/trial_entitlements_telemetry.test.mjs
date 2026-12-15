import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEffectiveEntitlements,
  TRIAL_DURATION_DAYS,
  TRIAL_LIMITS,
} from '../lib/entitlements.ts';
import {
  clientDeviceSignalsSchema,
  computeSaltedHash,
  isDisposableEmailDomain,
  maskEmail,
  maskIpAddress,
  normalizeEmailForAntiAbuse,
  parseUserAgentSummary,
} from '../lib/device-telemetry.ts';

test('1. Active 7-day reverse trial grants Pro features (except manual_tokens/infra/multi_workspace) with ESSAI badge', () => {
  const now = 1_800_000_000_000;
  const trialEndsAt = new Date(now + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const ents = computeEffectiveEntitlements({
    workspacePlan: 'free',
    ownerUserId: 'user-1',
    userId: 'user-1',
    role: 'client',
    isLifetimeFree: false,
    trialStatus: 'active',
    trialEndsAt,
    nowMs: now,
  });

  assert.equal(ents.accessTier, 'trial');
  assert.equal(ents.isTrialActive, true);
  assert.equal(ents.trialDaysRemaining, 7);
  assert.equal(ents.badgeLabel, 'ESSAI 7J');
  assert.equal(ents.features.ai_copilot, true);
  assert.equal(ents.features.crm, true);
  assert.equal(ents.features.inbox, true);
  assert.equal(ents.features.studio, true);
  assert.equal(ents.features.manual_tokens, false);
  assert.equal(ents.features.multi_workspace, false);
  assert.equal(ents.limits.monthlyPosts, TRIAL_LIMITS.monthlyPosts);
  assert.equal(ents.canMutateOwnWorkspace, true);
});

test('2. Expired 7-day trial automatically downgrades to strict Free plan and locks premium features', () => {
  const now = 1_800_000_000_000;
  const expiredAt = new Date(now - 60_000).toISOString();

  const ents = computeEffectiveEntitlements({
    workspacePlan: 'free',
    ownerUserId: 'user-1',
    userId: 'user-1',
    role: 'client',
    isLifetimeFree: false,
    trialStatus: 'active',
    trialEndsAt: expiredAt,
    nowMs: now,
  });

  assert.equal(ents.accessTier, 'free');
  assert.equal(ents.effectivePlan, 'free');
  assert.equal(ents.isTrialActive, false);
  assert.equal(ents.isExpired, true);
  assert.equal(ents.badgeLabel, 'FREE');
  assert.equal(ents.features.publish, true);
  assert.equal(ents.features.pulse_pages, true);
  assert.equal(ents.features.ai_copilot, false);
  assert.equal(ents.features.crm, false);
  assert.equal(ents.features.inbox, false);
  assert.equal(ents.features.studio, false);
  assert.equal(ents.limits.monthlyPosts, 5);
  assert.equal(ents.limits.monthlyAiCredits, 0);
});

test('3. Active paid subscription unlocks plan features; expired paid subscription downgrades to Free', () => {
  const now = 1_800_000_000_000;
  const activeSub = computeEffectiveEntitlements({
    workspacePlan: 'pro',
    ownerUserId: 'user-1',
    userId: 'user-1',
    role: 'admin',
    isLifetimeFree: false,
    trialStatus: 'converted',
    subscriptionStatus: 'active',
    subscriptionPlan: 'pro',
    subscriptionExpiresAt: new Date(now + 10 * 24 * 60 * 60 * 1000).toISOString(),
    nowMs: now,
  });
  assert.equal(activeSub.accessTier, 'paid');
  assert.equal(activeSub.badgeLabel, 'PRO');
  assert.equal(activeSub.subscriptionDaysRemaining, 10);
  assert.equal(activeSub.features.crm, true);

  const expiredSub = computeEffectiveEntitlements({
    workspacePlan: 'pro',
    ownerUserId: 'user-1',
    userId: 'user-1',
    role: 'client',
    isLifetimeFree: false,
    trialStatus: 'converted',
    subscriptionStatus: 'active',
    subscriptionPlan: 'pro',
    subscriptionExpiresAt: new Date(now - 5_000).toISOString(),
    nowMs: now,
  });
  assert.equal(expiredSub.accessTier, 'free');
  assert.equal(expiredSub.effectivePlan, 'free');
  assert.equal(expiredSub.isExpired, true);
  assert.equal(expiredSub.features.crm, false);
});

test('4. Super-Admin & Lifetime Free users retain full unlimited Agency access', () => {
  const superEnts = computeEffectiveEntitlements({
    workspacePlan: 'free',
    role: 'super_admin',
    isLifetimeFree: false,
  });
  assert.equal(superEnts.accessTier, 'super_admin');
  assert.equal(superEnts.badgeLabel, 'SUPER');
  assert.equal(superEnts.features.multi_workspace, true);

  const vipEnts = computeEffectiveEntitlements({
    workspacePlan: 'free',
    role: 'admin',
    isLifetimeFree: true,
  });
  assert.equal(vipEnts.accessTier, 'lifetime_free');
  assert.equal(vipEnts.badgeLabel, 'AGENCE');
  assert.equal(vipEnts.limits.monthlyPosts, null);
});

test('5. Anti-abuse email normalization, disposable domain block, hashing & strict device signals schema', () => {
  assert.equal(normalizeEmailForAntiAbuse('J.o.h.n+test99@gmail.com'), 'john@gmail.com');
  assert.equal(normalizeEmailForAntiAbuse('Test+alias@googlemail.com'), 'test@gmail.com');
  assert.equal(isDisposableEmailDomain('abuser@yopmail.com'), true);
  assert.equal(isDisposableEmailDomain('client@entreprise.ci'), false);

  const h1 = computeSaltedHash('john@gmail.com', 'email');
  const h2 = computeSaltedHash('john@gmail.com', 'email');
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);

  assert.equal(maskEmail('emmanuel@pulsesocial.ci'), 'em***@pulsesocial.ci');
  assert.equal(maskIpAddress('197.159.42.18'), '197.159.42.xxx');

  const ua = parseUserAgentSummary(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
  );
  assert.equal(ua.osName, 'Windows 10/11');
  assert.equal(ua.browserName, 'Chrome');
  assert.equal(ua.deviceType, 'desktop');

  assert.equal(
    clientDeviceSignalsSchema.safeParse({
      screenResolution: '1920x1080@1',
      timezone: 'Africa/Abidjan',
      hardwareConcurrency: 8,
    }).success,
    true
  );
  assert.equal(
    clientDeviceSignalsSchema.safeParse({
      screenResolution: '1920x1080@1',
      unexpectedField: 'injection',
    }).success,
    false
  );
});
