import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { z } from 'zod';

const BUSINESS_TYPES = [
  'solo_creator',
  'smb_brand',
  'agency',
  'community_manager',
  'other',
];

const ACQUISITION_SOURCES = [
  'linkedin',
  'instagram_tiktok',
  'google_search',
  'friend_referral',
  'whatsapp',
  'youtube',
  'other',
];

const PRIMARY_GOALS = [
  'schedule_content',
  'social_selling',
  'ai_creation',
  'multi_client',
];

const onboardingSchema = z
  .object({
    firstName: z.string().trim().min(2).max(60),
    lastName: z.string().trim().min(2).max(60),
    workspaceName: z.string().trim().min(2).max(80).optional(),
    businessType: z.enum(BUSINESS_TYPES),
    acquisitionSource: z.enum(ACQUISITION_SOURCES),
    primaryGoal: z.enum(PRIMARY_GOALS).optional().default('schedule_content'),
  })
  .strict();

test('1. Onboarding schema accepts valid Buffer-style registration payload', () => {
  const res = onboardingSchema.safeParse({
    firstName: 'Awa',
    lastName: 'Koné',
    workspaceName: 'Boutique Awa Abidjan',
    businessType: 'smb_brand',
    acquisitionSource: 'instagram_tiktok',
    primaryGoal: 'social_selling',
  });
  assert.equal(res.success, true);
  assert.equal(res.data.firstName, 'Awa');
  assert.equal(res.data.primaryGoal, 'social_selling');
});

test('2. Onboarding schema rejects invalid enums, short names, and mass assignment fields', () => {
  assert.equal(
    onboardingSchema.safeParse({
      firstName: 'A',
      lastName: 'Koné',
      businessType: 'smb_brand',
      acquisitionSource: 'linkedin',
    }).success,
    false
  );

  assert.equal(
    onboardingSchema.safeParse({
      firstName: 'Awa',
      lastName: 'Koné',
      businessType: 'invalid_type',
      acquisitionSource: 'linkedin',
    }).success,
    false
  );

  // Anti-mass-assignment: role / isLifetimeFree / workspaceId must be rejected
  assert.equal(
    onboardingSchema.safeParse({
      firstName: 'Awa',
      lastName: 'Koné',
      businessType: 'agency',
      acquisitionSource: 'linkedin',
      role: 'super_admin',
    }).success,
    false
  );

  assert.equal(
    onboardingSchema.safeParse({
      firstName: 'Awa',
      lastName: 'Koné',
      businessType: 'agency',
      acquisitionSource: 'linkedin',
      isLifetimeFree: true,
    }).success,
    false
  );
});

test('3. Register form, OnboardingModal, RoleGuard banners & Dashboard checklist are wired', () => {
  const loginSrc = fs.readFileSync('src/app/login/page.tsx', 'utf-8');
  const modalSrc = fs.readFileSync('src/components/OnboardingModal.tsx', 'utf-8');
  const guardSrc = fs.readFileSync('src/components/RoleGuard.tsx', 'utf-8');
  const dashSrc = fs.readFileSync('src/app/page.tsx', 'utf-8');

  assert.ok(loginSrc.includes('register-first-name') && loginSrc.includes('register-last-name'));
  assert.ok(loginSrc.includes('register-workspace-name') && loginSrc.includes('register-acquisition-source'));
  assert.ok(loginSrc.includes('register-business-type'));
  assert.ok(modalSrc.includes('data-testid="onboarding-modal"') && modalSrc.includes('/api/auth/onboarding'));
  assert.ok(guardSrc.includes('statusNotice') && guardSrc.includes('lifetime-free-banner') && guardSrc.includes('plan-status-banner'));
  assert.ok(dashSrc.includes('data-testid="getting-started-hub"') && dashSrc.includes('Ce que vous devez faire maintenant'));
  assert.ok(dashSrc.includes('Ce que vous débloquez avec Starter / Pro'));
});
