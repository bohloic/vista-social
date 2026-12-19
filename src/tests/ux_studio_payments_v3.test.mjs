import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeAllowedValue, buildUrlWithParams } from '../lib/url-state.ts';
import {
  safeMediaUrlSchema,
  postCreateSchema,
  postUpdateSchema,
  buildCleanPostUpdatePayload,
} from '../lib/post-validation.ts';
import {
  buildPublishPayloadText,
  partitionTargetAccounts,
  buildPublishExecutionReport,
  reconcilePostTargets,
  detectImageMimeFromBytes,
  getLinkedInApiVersions,
  isPostDueForPublishing,
  verifyCronBearerToken,
  PLATFORM_MEDIA_CAPABILITIES,
  validatePlatformMediaCompatibility,
  selectTikTokPrivacyLevel,
  buildYouTubeMetadata,
} from '../lib/social-publish-helpers.ts';
import { deduplicateComposioAccounts, inspectComposioProxyOutcome } from '../lib/composio.ts';
import { normalizeImageBufferForSocial } from '../lib/media-normalize.ts';
import sharp from 'sharp';
import {
  buildDeterministicMotionBlueprint,
  computeBackgroundMotionTransform,
  IMAGE_MOTION_LABELS,
  validateCloudflareAccountId,
} from '../lib/motion-studio.ts';
import {
  buildDeterministicFlowStoryboard,
  computeFlowScenePlan,
  validateAllowedVideoProxyUrl,
  validateProviderStatusUrl,
} from '../lib/flow-video-studio.ts';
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

test('3. Motion Design Blueprint, Cloudflare Account ID validation, 5 Image Motion transforms & cleaned Studio route', () => {
  const bp = buildDeterministicMotionBlueprint(
    'Formation marketing digital et automatisation IA -30%',
    'vibrant',
    '9:16'
  );
  assert.equal(bp.aspectRatio, '9:16');
  assert.ok(bp.headline.toLowerCase().includes('formation'));
  assert.equal(bp.badge, '-30%');
  assert.equal(bp.backgroundImageUrl, null);
  assert.ok(['ecommerce_promo', 'education_event', 'tech_ai'].includes(bp.sceneMotif));
  assert.ok(IMAGE_MOTION_LABELS.some((m) => m.id === bp.imageMotion));
  assert.notEqual(getLocalFlyerFallback('Formation marketing digital IA'), '/flyers/food-burger.svg');

  // Cloudflare Account ID validation (strict hex check, anti-path-traversal)
  assert.equal(validateCloudflareAccountId('0123456789abcdef0123456789abcdef').valid, true);
  assert.equal(validateCloudflareAccountId('').valid, false);
  assert.equal(validateCloudflareAccountId('short').valid, false);
  assert.equal(validateCloudflareAccountId('../etc/passwd').valid, false);
  assert.equal(validateCloudflareAccountId('https://api.cloudflare.com/1234567890abcdef').valid, false);

  // Every imageMotion mode must produce real non-static transforms between p=0, p=0.5, p=1
  for (const mode of IMAGE_MOTION_LABELS.map((m) => m.id)) {
    const t0 = computeBackgroundMotionTransform(0, 1080, 1080, mode);
    const t5 = computeBackgroundMotionTransform(0.5, 1080, 1080, mode);
    const t1 = computeBackgroundMotionTransform(1, 1080, 1080, mode);

    const moved =
      Math.abs(t0.scale - t5.scale) > 0.005 ||
      Math.abs(t5.scale - t1.scale) > 0.005 ||
      Math.abs(t0.offsetX - t1.offsetX) > 5 ||
      Math.abs(t0.cardFloatY - t5.cardFloatY) > 1 ||
      Math.abs(t0.rotationRad - t5.rotationRad) > 0.002;
    assert.equal(moved, true, `imageMotion "${mode}" must animate across progress`);
  }

  // Ensure removed connectors are absent and Cloudflare + FLUX are wired in generate-media route
  const routePath = path.resolve(process.cwd(), 'src/app/api/ai/generate-media/route.ts');
  const routeSrc = fs.readFileSync(routePath, 'utf8');
  assert.equal(/leonardo|n8n|gemini_imagen/i.test(routeSrc), false);
  assert.ok(routeSrc.includes('CLOUDFLARE_ACCOUNT_ID'));
  assert.ok(routeSrc.includes('@cf/black-forest-labs/flux-1-schnell'));
  assert.ok(routeSrc.includes('HUGGINGFACE_API_KEY'));
});

test('4. Free plan enforces strict post-trial quotas (1 social, 1 member, 5 posts, 0 AI) & strict workspace schemas', () => {
  assert.equal(PLAN_CATALOG.free.limits.socialAccounts, 1);
  assert.equal(PLAN_CATALOG.free.limits.teamMembers, 1);
  assert.equal(PLAN_CATALOG.free.limits.monthlyPosts, 5);
  assert.equal(PLAN_CATALOG.free.limits.monthlyAiCredits, 0);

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

test('6. Post Update Payload Cleaning (Anti-422) & Social Publisher Guardrails', async () => {
  const dirtyDbPost = {
    id: '11111111-1111-4111-8111-111111111111',
    workspace_id: '22222222-2222-4222-8222-222222222222',
    author_name: 'Emmanuel Kouassi',
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T11:00:00.000Z',
    channel_customizations: { target_accounts: ['platform:linkedin'] },
    error_message: 'Previous transient error',
    content: 'Publication LinkedIn corrigee et prete pour 2027.',
    post_type: 'post',
    media_urls: ['https://example.supabase.co/storage/v1/object/public/post-media/demo.png'],
    status: 'published',
    scheduled_for: '2026-12-14T11:01:00.000Z',
    published_at: null,
    first_comment: '#MarketingB2B #SocialSelling',
    target_accounts: ['33333333-3333-4333-8333-333333333333'],
    tags: ['strategie'],
  };

  // Raw DB object MUST still be rejected by .strict()
  const rawResult = postUpdateSchema.safeParse(dirtyDbPost);
  assert.equal(rawResult.success, false, 'postUpdateSchema.strict() must reject DB metadata keys');

  // Cleaned payload MUST pass postUpdateSchema cleanly (prevents PUT /api/posts 422)
  const cleaned = buildCleanPostUpdatePayload(dirtyDbPost);
  const cleanedResult = postUpdateSchema.safeParse(cleaned);
  assert.equal(cleanedResult.success, true, 'buildCleanPostUpdatePayload must pass strict validation');
  assert.equal('workspace_id' in cleaned, false);
  assert.equal('channel_customizations' in cleaned, false);

  // Caption + first_comment concatenation must be idempotent
  const combined = buildPublishPayloadText('Bonjour reseau', '#PulseSocial #CM');
  assert.equal(combined, 'Bonjour reseau\n\n#PulseSocial #CM');
  assert.equal(
    buildPublishPayloadText('Bonjour reseau #PulseSocial', '#PulseSocial'),
    'Bonjour reseau #PulseSocial'
  );

  // Unlinked platform:* targets must NEVER be falsely reported as published
  const partitioned = partitionTargetAccounts(['platform:linkedin']);
  assert.equal(partitioned.uuidTargets.length, 0);
  assert.deepEqual(partitioned.unlinkedPlatforms, ['linkedin']);

  const unlinkedReport = buildPublishExecutionReport([], partitioned.unlinkedPlatforms);
  assert.equal(unlinkedReport.attempted, 0);
  assert.equal(unlinkedReport.publishedCount, 0);
  assert.deepEqual(unlinkedReport.unlinkedPlatforms, ['linkedin']);
});

test('7. Composio deduplication prevents UUID churn & reconcilePostTargets heals orphaned UUIDs', () => {
  const deduped = deduplicateComposioAccounts(
    [
      { id: 'ca_new_1', platform: 'linkedin', username: 'konanboh99@gmail.com', accountName: 'Emmanuel Kouassi', status: 'ACTIVE' },
      { id: 'ca_canonical', platform: 'linkedin', username: '@KonanBoh99@gmail.com', accountName: 'Emmanuel Kouassi', status: 'ACTIVE' },
    ],
    new Set(['ca_canonical'])
  );
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].id, 'ca_canonical');

  const workspaceAccounts = [
    { id: 'a381072b-a6b3-4997-bdae-9000d852119a', platform: 'linkedin', account_name: 'Emmanuel Kouassi', is_connected: true },
    { id: '99999999-9999-4999-8999-999999999999', platform: 'gmail', account_name: 'Gmail', is_connected: true },
  ];

  // Valid UUID + virtual disconnected platform preserved, Gmail excluded
  const mixed = reconcilePostTargets({
    rawTargets: ['a381072b-a6b3-4997-bdae-9000d852119a', 'platform:tiktok', 'platform:gmail'],
    workspaceAccounts,
  });
  assert.deepEqual(mixed.targetAccounts, ['a381072b-a6b3-4997-bdae-9000d852119a', 'platform:tiktok']);
  assert.deepEqual(mixed.targetPlatforms, ['linkedin', 'tiktok']);
  assert.equal(mixed.resolvedSnapshots.length, 1);

  // Orphaned UUID resolved via targetPlatforms
  const viaPlatform = reconcilePostTargets({
    rawTargets: ['de022b04-b7cb-4c24-97a0-a02196b9b16d'],
    targetPlatforms: ['linkedin'],
    workspaceAccounts,
  });
  assert.deepEqual(viaPlatform.targetAccounts, ['a381072b-a6b3-4997-bdae-9000d852119a']);
  assert.deepEqual(viaPlatform.targetPlatforms, ['linkedin']);

  // Legacy orphaned UUID with empty targetPlatforms auto-heals to workspace publishing accounts (ignoring gmail)
  const legacyHealed = reconcilePostTargets({
    rawTargets: ['de022b04-b7cb-4c24-97a0-a02196b9b16d', '367488b4-5ca2-49e7-a0eb-0f29501dfddb'],
    workspaceAccounts,
  });
  assert.deepEqual(legacyHealed.targetAccounts, ['a381072b-a6b3-4997-bdae-9000d852119a']);
  assert.deepEqual(legacyHealed.targetPlatforms, ['linkedin']);
  assert.equal(legacyHealed.resolvedSnapshots[0].account_name, 'Emmanuel Kouassi');
});

test('8. LinkedIn Image Transcoding (WebP->JPEG), Composio Proxy Errors & Cron Scheduler Guards', async () => {
  // 1) Magic bytes detection catches mislabeled WebP (exact header seen in production post)
  const webpHeader = Buffer.from('UklGRpiJAwBXRUJQVlA4', 'base64');
  assert.equal(detectImageMimeFromBytes(webpHeader), 'image/webp');
  assert.equal(
    detectImageMimeFromBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])),
    'image/jpeg'
  );
  assert.equal(
    detectImageMimeFromBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])),
    'image/png'
  );
  assert.equal(
    detectImageMimeFromBytes(Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0, 0, 0])),
    'image/gif'
  );

  // 2) Real sharp transcoding converts mislabeled WebP into genuine JPEG bytes for LinkedIn
  const realWebp = await sharp({
    create: { width: 32, height: 32, channels: 4, background: { r: 124, g: 58, b: 237, alpha: 1 } },
  })
    .webp()
    .toBuffer();
  assert.equal(detectImageMimeFromBytes(realWebp), 'image/webp');

  const normalized = await normalizeImageBufferForSocial(realWebp, 'image/jpeg');
  assert.equal(normalized.converted, true);
  assert.equal(normalized.mimeType, 'image/jpeg');
  assert.equal(normalized.ext, '.jpg');
  assert.equal(detectImageMimeFromBytes(normalized.buffer), 'image/jpeg');

  // 3) LinkedIn API version list uses last 3 completed months (never future version)
  assert.deepEqual(getLinkedInApiVersions(new Date('2026-12-19T09:00:00Z')), [
    '202611',
    '202610',
    '202609',
  ]);

  // 4) Composio proxy envelope detects hidden upstream 4xx/5xx & extracts x-restli-id
  const failedEnvelope = inspectComposioProxyOutcome({
    successful: false,
    error: 'Upstream failed',
  });
  assert.equal(failedEnvelope.ok, false);

  const nested401 = inspectComposioProxyOutcome({
    successful: true,
    data: {
      status: 401,
      response_data: { message: 'Unauthorized LinkedIn token' },
    },
  });
  assert.equal(nested401.ok, false);
  assert.equal(nested401.status, 401);
  assert.ok((nested401.error || '').includes('Unauthorized'));

  const ok201 = inspectComposioProxyOutcome({
    successful: true,
    data: {
      status: 201,
      headers: { 'X-RestLi-Id': 'urn:li:share:1234567890' },
    },
  });
  assert.equal(ok201.ok, true);
  assert.equal(ok201.status, 201);
  assert.equal(ok201.headers?.['x-restli-id'], 'urn:li:share:1234567890');

  // 5) Scheduled post due check & timing-safe CRON_SECRET verification
  const now = new Date('2026-12-19T10:00:00Z');
  assert.equal(isPostDueForPublishing({ status: 'scheduled', scheduled_for: '2026-12-19T09:59:00Z' }, now), true);
  assert.equal(isPostDueForPublishing({ status: 'approved', scheduled_for: '2026-12-19T10:00:00Z' }, now), true);
  assert.equal(isPostDueForPublishing({ status: 'scheduled', scheduled_for: '2026-12-19T10:05:00Z' }, now), false);
  assert.equal(isPostDueForPublishing({ status: 'draft', scheduled_for: '2026-12-19T09:00:00Z' }, now), false);
  assert.equal(isPostDueForPublishing({ status: 'published', scheduled_for: '2026-12-19T09:00:00Z' }, now), false);

  const secret = 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
  assert.equal(verifyCronBearerToken(`Bearer ${secret}`, secret), true);
  assert.equal(verifyCronBearerToken(`Bearer ${secret}x`, secret), false);
  assert.equal(verifyCronBearerToken(secret, secret), false);
  assert.equal(verifyCronBearerToken('Bearer short', 'short'), false);
  assert.equal(verifyCronBearerToken(null, secret), false);
});

test('9. All 9 Social Networks Media Matrix, Validators & Publisher Wiring', () => {
  const expectedPlatforms = [
    'linkedin',
    'facebook',
    'instagram',
    'twitter',
    'tiktok',
    'pinterest',
    'youtube',
    'threads',
    'whatsapp',
  ];

  // 1) All 9 platforms registered with full video capability
  for (const plat of expectedPlatforms) {
    assert.ok(PLATFORM_MEDIA_CAPABILITIES[plat], `Missing capability entry for ${plat}`);
    assert.equal(PLATFORM_MEDIA_CAPABILITIES[plat].video, true, `${plat} must support video`);
  }

  // 2) Platform-native media rules enforced strictly
  assert.equal(validatePlatformMediaCompatibility('instagram', { images: 0, videos: 0 }).ok, false);
  assert.equal(validatePlatformMediaCompatibility('instagram', { images: 2, videos: 0 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('instagram', { images: 0, videos: 1 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('tiktok', { images: 0, videos: 0 }).ok, false);
  assert.equal(validatePlatformMediaCompatibility('pinterest', { images: 0, videos: 0 }).ok, false);
  assert.equal(validatePlatformMediaCompatibility('youtube', { images: 1, videos: 0 }).ok, false);
  assert.equal(validatePlatformMediaCompatibility('youtube', { images: 0, videos: 1 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('linkedin', { images: 0, videos: 0 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('twitter', { images: 0, videos: 0 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('threads', { images: 0, videos: 0 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('whatsapp', { images: 0, videos: 0 }).ok, true);
  assert.equal(validatePlatformMediaCompatibility('unknown_net', { images: 1, videos: 0 }).ok, false);

  // 3) TikTok privacy level priority + safe SELF_ONLY fallback
  assert.equal(selectTikTokPrivacyLevel(['SELF_ONLY', 'PUBLIC_TO_EVERYONE']), 'PUBLIC_TO_EVERYONE');
  assert.equal(selectTikTokPrivacyLevel(['MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR']), 'FOLLOWER_OF_CREATOR');
  assert.equal(selectTikTokPrivacyLevel([]), 'SELF_ONLY');

  // 4) YouTube metadata formatting (<= 100 char title, #Shorts appended when postType === 'short')
  const ytShort = buildYouTubeMetadata('Astuce productivité IA\nDécouvrez comment gagner 2h par jour', 'short');
  assert.ok(ytShort.title.includes('#Shorts'));
  assert.ok(ytShort.title.length <= 100);
  assert.ok(ytShort.description.includes('#Shorts'));

  const ytLong = buildYouTubeMetadata('A'.repeat(180), 'post');
  assert.equal(ytLong.title.length, 100);

  // 5) Static wiring check: social-publisher.ts routes all 9 platforms cleanly
  const pubSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/social-publisher.ts'), 'utf8');
  for (const plat of expectedPlatforms) {
    assert.ok(pubSrc.includes(`case '${plat}':`), `social-publisher.ts missing case '${plat}'`);
  }
});

test('8. Flow Studio IA (12s-30s), HuggingFace 410 fix, anti-SSRF video proxy/poll & API security guards', () => {
  // 1) HuggingFace FLUX 410 endpoint retired & replaced with live fal-ai/wavespeed routers + 30s duration
  const mediaRouteSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/ai/generate-media/route.ts'),
    'utf8'
  );
  assert.equal(
    mediaRouteSrc.includes('router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell'),
    false,
    'Deprecated 410 endpoint must not remain in generate-media/route.ts'
  );
  assert.ok(mediaRouteSrc.includes('router.huggingface.co/fal-ai/fal-ai/flux/schnell'));
  assert.ok(mediaRouteSrc.includes('.max(30)'));

  // 2) Flow scene plan splits 12s..30s cleanly into 3-6 balanced shots
  for (const dur of [12, 15, 20, 25, 30]) {
    const plan = computeFlowScenePlan(dur);
    assert.ok(plan.length >= 3 && plan.length <= 6);
    assert.equal(
      plan.reduce((a, b) => a + b, 0),
      dur,
      `Sum of scene durations must equal ${dur}s`
    );
  }
  assert.equal(computeFlowScenePlan(4).reduce((a, b) => a + b, 0), 12);
  assert.equal(computeFlowScenePlan(90).reduce((a, b) => a + b, 0), 30);

  // 3) Deterministic storyboard builder produces coherent multi-scene action prompts
  const sb = buildDeterministicFlowStoryboard(
    'Un entrepreneur marche dans son bureau et présente une montre connectée',
    20,
    '9:16',
    'cinematic',
    'data:image/jpeg;base64,/9j/4AAQ'
  );
  assert.equal(sb.scenes.length, 4);
  assert.equal(sb.totalDurationSec, 20);
  assert.equal(sb.scenes[0].startImageUrl, 'data:image/jpeg;base64,/9j/4AAQ');
  assert.ok(sb.characterBible.length > 10);

  // 4) Strict anti-SSRF allowlist on video proxy & polling URLs
  assert.equal(validateAllowedVideoProxyUrl('https://v3b.fal.media/files/b/video.mp4').valid, true);
  assert.equal(validateAllowedVideoProxyUrl('https://replicate.delivery/pbxt/abc/out.mp4').valid, true);
  assert.equal(
    validateAllowedVideoProxyUrl('https://generativelanguage.googleapis.com/download/v1beta/files/x?alt=media').valid,
    true
  );
  assert.equal(validateAllowedVideoProxyUrl('http://v3b.fal.media/files/b/video.mp4').valid, false);
  assert.equal(validateAllowedVideoProxyUrl('https://127.0.0.1/video.mp4').valid, false);
  assert.equal(validateAllowedVideoProxyUrl('https://169.254.169.254/latest/meta-data').valid, false);
  assert.equal(validateAllowedVideoProxyUrl('https://evil.example.com/payload.mp4').valid, false);

  assert.equal(validateProviderStatusUrl('fal', 'https://queue.fal.run/requests/req_123/status').valid, true);
  assert.equal(validateProviderStatusUrl('fal', 'https://evil.com/status').valid, false);
  assert.equal(validateProviderStatusUrl('replicate', 'https://api.replicate.com/v1/predictions/abc123').valid, true);
  assert.equal(validateProviderStatusUrl('replicate', 'https://api.replicate.com/v1/models/x').valid, false);
  assert.equal(validateProviderStatusUrl('veo', 'models/veo-2.0-generate-001/operations/op_123').valid, true);
  assert.equal(validateProviderStatusUrl('veo', '../../etc/passwd').valid, false);

  // 5) API routes enforce requireUser, checkRateLimit & strict Zod schemas
  const sbRouteSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/ai/video-storyboard/route.ts'),
    'utf8'
  );
  const vidRouteSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/app/api/ai/generate-video/route.ts'),
    'utf8'
  );
  for (const src of [sbRouteSrc, vidRouteSrc]) {
    assert.ok(src.includes('requireUser('));
    assert.ok(src.includes('checkRateLimit('));
    assert.ok(src.includes('.strict()'));
  }
});
