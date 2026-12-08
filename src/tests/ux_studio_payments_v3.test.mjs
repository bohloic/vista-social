import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeAllowedValue, buildUrlWithParams } from '../lib/url-state.ts';
import { safeMediaUrlSchema, postCreateSchema, postUpdateSchema } from '../lib/post-validation.ts';
import {
  buildDeterministicMotionBlueprint,
  validateExternalStudioUrl,
} from '../lib/motion-studio.ts';
import { getLocalFlyerFallback } from '../lib/flyer-studio.ts';
import { PLAN_CATALOG } from '../lib/plans.ts';
import { createWorkspaceSchema, switchWorkspaceSchema } from '../lib/workspace-validation.ts';
import { isSuccessfulPaymentStatus, resolvePaymentPayer } from '../lib/payment-payer.ts';

test('1. URL tab persistence helpers sanitize allowlisted tabs and preserve query params', () => {
  const tabs = ['oauth', 'accounts', 'team', 'supervision', 'profile', 'security'];
  assert.equal(sanitizeAllowedValue('team', tabs, 'profile'), 'team');
  assert.equal(sanitizeAllowedValue('injected<script>', tabs, 'profile'), 'profile');

  const updated = buildUrlWithParams('/settings?tab=supervision&subtab=payments', {
    subtab: 'workspaces',
    connected: null,
  });
  assert.equal(updated, '/settings?tab=supervision&subtab=workspaces');
});

test('2. Post media & target_accounts validation: nominal, negative & XSS/anti-mass-assignment', () => {
  // Nominal: planned platform target + data:video/webm + /uploads/
  const validPost = postCreateSchema.safeParse({
    workspace_id: '11111111-1111-4111-8111-111111111111',
    content: 'Lancement collection Afrique de l’Ouest',
    post_type: 'reel',
    media_urls: [
      '/uploads/demo.png',
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE=',
      'data:video/webm;base64,GkXfo59ChoEBQveBAULygQ==',
    ],
    target_accounts: ['platform:facebook', 'platform:tiktok'],
    scheduled_for: '2026-12-10T18:30:00.000Z',
  });
  assert.equal(validPost.success, true);

  // Negative: dangerous SVG/HTML/javascript media URLs rejected
  assert.equal(safeMediaUrlSchema.safeParse('javascript:alert(1)').success, false);
  assert.equal(safeMediaUrlSchema.safeParse('data:image/svg+xml;base64,PHN2Zz4=').success, false);
  assert.equal(safeMediaUrlSchema.safeParse('data:text/html;base64,PHNjcmlwdD4=').success, false);
  assert.equal(safeMediaUrlSchema.safeParse('/uploads/../../etc/passwd').success, false);

  // Anti-mass-assignment: .strict() rejects undeclared fields
  const massAssign = postUpdateSchema.safeParse({
    id: '22222222-2222-4222-8222-222222222222',
    content: 'Update',
    is_admin_override: true,
  });
  assert.equal(massAssign.success, false);
});

test('3. Motion Design Blueprint never falls back to burger on non-food prompts & Studio anti-SSRF', () => {
  const bp = buildDeterministicMotionBlueprint(
    'Formation marketing digital et automatisation IA -30%',
    'vibrant',
    '9:16'
  );
  assert.equal(bp.aspectRatio, '9:16');
  assert.ok(bp.headline.toLowerCase().includes('formation'));
  assert.equal(bp.badge, '-30%');
  assert.equal(bp.backgroundImageUrl, null);
  assert.notEqual(getLocalFlyerFallback('Formation marketing digital IA'), '/flyers/food-burger.svg');

  // Anti-SSRF validation for custom n8n webhook URLs
  assert.equal(validateExternalStudioUrl('https://n8n.monagence.com/webhook/studio').valid, true);
  assert.equal(validateExternalStudioUrl('http://n8n.monagence.com/webhook/studio').valid, false);
  assert.equal(validateExternalStudioUrl('https://localhost:5678/webhook').valid, false);
  assert.equal(validateExternalStudioUrl('https://127.0.0.1/webhook').valid, false);
  assert.equal(validateExternalStudioUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateExternalStudioUrl('https://10.0.0.5/webhook').valid, false);
  assert.equal(validateExternalStudioUrl('https://192.168.1.20/webhook').valid, false);
});

test('4. Free plan allows team workflow creation (>= 3 members) & strict workspace schemas', () => {
  assert.equal((PLAN_CATALOG.free.limits.teamMembers || 0) >= 3, true);

  assert.equal(
    createWorkspaceSchema.safeParse({ name: 'Équipe Growth Abidjan', workflowMode: 'team' }).success,
    true
  );
  assert.equal(
    createWorkspaceSchema.safeParse({ name: 'Équipe', plan: 'agency' }).success, // mass assignment rejected
    false
  );
  assert.equal(
    switchWorkspaceSchema.safeParse({ workspaceId: 'not-a-uuid' }).success,
    false
  );
});

test('5. Payment payer resolution & status normalization (SUCCESS / successful)', () => {
  assert.equal(isSuccessfulPaymentStatus('successful'), true);
  assert.equal(isSuccessfulPaymentStatus('SUCCESS'), true);
  assert.equal(isSuccessfulPaymentStatus('pending'), false);
  assert.equal(isSuccessfulPaymentStatus('failed'), false);

  const profiles = new Map([
    ['u-1', { id: 'u-1', full_name: 'Awa Koné', email: 'awa@entreprise.ci', role: 'admin' }],
  ]);

  // 1) Direct user_id match
  const fromUser = resolvePaymentPayer({
    tx: { user_id: 'u-1', phone_number: '+2250701020304', metadata: {} },
    profileById: profiles,
    workspaceOwner: null,
  });
  assert.equal(fromUser.payer_source, 'user');
  assert.equal(fromUser.payer_name, 'Awa Koné');
  assert.equal(fromUser.payer_email, 'awa@entreprise.ci');
  assert.equal(fromUser.payer_phone, '+2250701020304');

  // 2) Metadata fallback when user_id absent
  const fromMeta = resolvePaymentPayer({
    tx: {
      user_id: null,
      phone_number: '+2250700000000',
      metadata: { payer_name: 'Koffi Yao', payer_email: 'koffi@studio.ci' },
    },
    profileById: profiles,
    workspaceOwner: null,
  });
  assert.equal(fromMeta.payer_source, 'metadata');
  assert.equal(fromMeta.payer_name, 'Koffi Yao');
  assert.equal(fromMeta.payer_phone, '');

  // 3) Legacy workspace owner fallback
  const fromOwner = resolvePaymentPayer({
    tx: { user_id: null, phone_number: null, metadata: null },
    profileById: profiles,
    workspaceOwner: { id: 'u-2', full_name: 'Moussa Diallo', email: 'moussa@agence.sn' },
  });
  assert.equal(fromOwner.payer_source, 'workspace_owner');
  assert.equal(fromOwner.payer_name, 'Moussa Diallo');
});
