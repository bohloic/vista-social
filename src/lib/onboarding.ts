import { z } from 'zod';

export const BUSINESS_TYPE_VALUES = [
  'solo_creator',
  'smb_brand',
  'agency',
  'community_manager',
  'other',
] as const;

export type BusinessType = (typeof BUSINESS_TYPE_VALUES)[number];

export const BUSINESS_TYPE_OPTIONS: Array<{
  value: BusinessType;
  label: string;
  description: string;
}> = [
  {
    value: 'solo_creator',
    label: 'Créateur / Solo',
    description: 'Freelance, coach, influenceur ou marque personnelle',
  },
  {
    value: 'smb_brand',
    label: 'PME / Commerce',
    description: 'Boutique, restaurant, startup ou entreprise locale',
  },
  {
    value: 'agency',
    label: 'Agence digitale',
    description: 'Gestion multi-clients & validation éditoriale',
  },
  {
    value: 'community_manager',
    label: 'Community Manager',
    description: 'Animation de communautés & social selling',
  },
  {
    value: 'other',
    label: 'Autre',
    description: 'Association, média, institution ou projet en lancement',
  },
];

export const ACQUISITION_SOURCE_VALUES = [
  'linkedin',
  'instagram_tiktok',
  'google_search',
  'friend_referral',
  'whatsapp',
  'youtube',
  'other',
] as const;

export type AcquisitionSource = (typeof ACQUISITION_SOURCE_VALUES)[number];

export const ACQUISITION_SOURCE_OPTIONS: Array<{
  value: AcquisitionSource;
  label: string;
}> = [
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'instagram_tiktok', label: 'Instagram / TikTok' },
  { value: 'google_search', label: 'Recherche Google' },
  { value: 'friend_referral', label: 'Recommandation / Ami' },
  { value: 'whatsapp', label: 'WhatsApp / Communauté' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'other', label: 'Autre' },
];

export const PRIMARY_GOAL_VALUES = [
  'schedule_content',
  'social_selling',
  'ai_creation',
  'multi_client',
] as const;

export type PrimaryGoal = (typeof PRIMARY_GOAL_VALUES)[number];

export const PRIMARY_GOAL_OPTIONS: Array<{
  value: PrimaryGoal;
  label: string;
  description: string;
}> = [
  {
    value: 'schedule_content',
    label: 'Programmer mes posts',
    description: 'Planifier un calendrier multi-réseaux régulier',
  },
  {
    value: 'social_selling',
    label: 'Vendre via Social Selling',
    description: 'Convertir commentaires et DMs en ventes Mobile Money',
  },
  {
    value: 'ai_creation',
    label: "Créer plus vite avec l'IA",
    description: 'Générer légendes, idées et visuels HD en quelques secondes',
  },
  {
    value: 'multi_client',
    label: 'Gérer plusieurs marques',
    description: 'Centraliser vos clients, équipes et validations',
  },
];

export const onboardingSubmissionSchema = z
  .object({
    firstName: z
      .string()
      .trim()
      .min(2, 'Le prénom doit contenir au moins 2 caractères.')
      .max(60, 'Le prénom est trop long.'),
    lastName: z
      .string()
      .trim()
      .min(2, 'Le nom doit contenir au moins 2 caractères.')
      .max(60, 'Le nom est trop long.'),
    workspaceName: z
      .string()
      .trim()
      .min(2, "Le nom de l'espace doit contenir au moins 2 caractères.")
      .max(80, "Le nom de l'espace est trop long.")
      .optional(),
    businessType: z.enum(BUSINESS_TYPE_VALUES, {
      errorMap: () => ({ message: 'Veuillez sélectionner votre profil.' }),
    }),
    acquisitionSource: z.enum(ACQUISITION_SOURCE_VALUES, {
      errorMap: () => ({ message: 'Veuillez indiquer comment vous nous avez connu.' }),
    }),
    primaryGoal: z
      .enum(PRIMARY_GOAL_VALUES)
      .optional()
      .default('schedule_content'),
  })
  .strict();

export type OnboardingSubmissionInput = z.infer<typeof onboardingSubmissionSchema>;

export function splitFullName(fullName?: string | null): {
  firstName: string;
  lastName: string;
} {
  const clean = String(fullName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!clean) return { firstName: '', lastName: '' };
  const parts = clean.split(' ');
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: '' };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
  };
}

export function getBusinessTypeLabel(value?: string | null): string {
  const found = BUSINESS_TYPE_OPTIONS.find((opt) => opt.value === value);
  return found ? found.label : value || 'Non renseigné';
}

export function getAcquisitionSourceLabel(value?: string | null): string {
  const found = ACQUISITION_SOURCE_OPTIONS.find((opt) => opt.value === value);
  return found ? found.label : value || 'Non renseigné';
}

export function getPrimaryGoalLabel(value?: string | null): string {
  const found = PRIMARY_GOAL_OPTIONS.find((opt) => opt.value === value);
  return found ? found.label : value || 'Non renseigné';
}
