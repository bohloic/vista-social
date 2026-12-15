import { z } from 'zod';
import type { Post } from './types';

/**
 * Validates post media URLs safely:
 * - Allows https:// and http:// URLs
 * - Allows safe relative upload/studio paths (/uploads/..., /flyers/...)
 * - Allows safe raster image & WebM/MP4 video data URLs (explicitly blocks SVG/HTML/JS XSS)
 */
export const safeMediaUrlSchema = z
  .string()
  .min(1)
  .max(15_000_000, 'Fichier média trop volumineux')
  .refine((val) => {
    const trimmed = val.trim();
    if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/flyers/')) {
      return !trimmed.includes('..');
    }
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return true;
    }
    if (/^data:video\/(webm|mp4);(?:codecs=[^;]+;)?base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return true;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        new URL(trimmed);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }, 'URL média invalide ou non autorisée');

export const postCreateSchema = z
  .object({
    workspace_id: z.string().uuid('workspace_id doit être un UUID valide'),
    author_name: z.string().min(1).default('Pulse CM'),
    content: z.string().min(1, 'Le contenu est requis').max(5000, 'Contenu trop volumineux'),
    post_type: z.enum(['post', 'reel', 'story', 'carousel', 'thread', 'short', 'pin']).default('post'),
    media_urls: z.array(safeMediaUrlSchema).default([]),
    status: z
      .enum(['draft', 'needs_approval', 'approved', 'scheduled', 'publishing', 'published', 'failed'])
      .default('scheduled'),
    scheduled_for: z.string().min(1, 'Date de programmation requise'),
    published_at: z.string().nullable().optional(),
    target_accounts: z.array(z.string().min(1).max(120)).min(1, 'Sélectionnez au moins un réseau ou compte cible'),
    first_comment: z.string().max(2000).nullable().optional(),
    tags: z.array(z.string()).default([]),
  })
  .strict();

export const postUpdateSchema = z
  .object({
    id: z.string().uuid('Identifiant du post invalide (UUID requis)'),
    content: z.string().min(1).max(5000).optional(),
    post_type: z.enum(['post', 'reel', 'story', 'carousel', 'thread', 'short', 'pin']).optional(),
    media_urls: z.array(safeMediaUrlSchema).optional(),
    status: z
      .enum(['draft', 'needs_approval', 'approved', 'scheduled', 'publishing', 'published', 'failed'])
      .optional(),
    scheduled_for: z.string().optional(),
    published_at: z.string().nullable().optional(),
    first_comment: z.string().max(2000).nullable().optional(),
    target_accounts: z.array(z.string().min(1).max(120)).optional(),
    tags: z.array(z.string()).optional(),
  })
  .strict();

/**
 * Strips database-only properties (workspace_id, created_at, updated_at, channel_customizations, etc.)
 * so PUT /api/posts always passes strict Zod validation cleanly.
 */
export function buildCleanPostUpdatePayload(post: Partial<Post> & { id: string }) {
  return {
    id: post.id,
    ...(post.content !== undefined ? { content: post.content } : {}),
    ...(post.post_type !== undefined ? { post_type: post.post_type } : {}),
    ...(Array.isArray(post.media_urls) ? { media_urls: post.media_urls } : {}),
    ...(post.status !== undefined ? { status: post.status } : {}),
    ...(post.scheduled_for !== undefined ? { scheduled_for: post.scheduled_for } : {}),
    ...(post.published_at !== undefined ? { published_at: post.published_at } : {}),
    ...(post.first_comment !== undefined ? { first_comment: post.first_comment } : {}),
    ...(Array.isArray(post.target_accounts) ? { target_accounts: post.target_accounts } : {}),
    ...(Array.isArray(post.tags) ? { tags: post.tags } : {}),
  };
}
