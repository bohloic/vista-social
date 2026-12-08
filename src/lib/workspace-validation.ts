import { z } from 'zod';

export const createWorkspaceSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, 'Le nom du workspace doit contenir au moins 2 caractères')
      .max(100, 'Nom trop long'),
    workflowMode: z.enum(['solo', 'team', 'agency']).default('team'),
  })
  .strict();

export const switchWorkspaceSchema = z
  .object({
    workspaceId: z.string().uuid('workspaceId doit être un UUID valide'),
  })
  .strict();
