'use client';

import React, { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { SocialAccount, Post, SocialPlatform, PostType } from '@/lib/types';
import { PlatformPreview } from './PlatformPreview';
import { Avatar } from './Avatar';
import { MotionStudioPanel } from './MotionStudioPanel';
import {
  CURATED_FLYER_PRESETS,
  renderFlyerCompositeToDataUrl,
  CuratedFlyerPreset,
} from '@/lib/flyer-studio';
import {
  X,
  Sparkles,
  Calendar,
  Clock,
  Image as ImageIcon,
  Check,
  Hash,
  AlertCircle,
  Wand2,
  Loader2,
  Upload,
  Film,
  CheckCircle2,
  Layers,
  RotateCcw,
  Link2,
} from 'lucide-react';

interface ComposerModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: SocialAccount[];
  onSavePost: (post: Omit<Post, 'id' | 'created_at'>) => void | Promise<any>;
  editingPost?: Post | null;
  onUpdatePost?: (updated: Post) => void | Promise<any>;
}

const PUBLISHING_PLATFORMS: Array<{
  id: SocialPlatform;
  label: string;
  badgeClass: string;
}> = [
  { id: 'instagram', label: 'Instagram', badgeClass: 'bg-pink-500/20 text-pink-300 border-pink-500/40' },
  { id: 'facebook', label: 'Facebook', badgeClass: 'bg-blue-500/20 text-blue-300 border-blue-500/40' },
  { id: 'tiktok', label: 'TikTok', badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  { id: 'linkedin', label: 'LinkedIn', badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  { id: 'twitter', label: 'X', badgeClass: 'bg-slate-600/30 text-slate-200 border-slate-500/40' },
  { id: 'pinterest', label: 'Pinterest', badgeClass: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  { id: 'youtube', label: 'YouTube', badgeClass: 'bg-red-500/20 text-red-300 border-red-500/40' },
  { id: 'threads', label: 'Threads', badgeClass: 'bg-zinc-600/30 text-zinc-200 border-zinc-500/40' },
  { id: 'whatsapp', label: 'WhatsApp', badgeClass: 'bg-green-500/20 text-green-300 border-green-500/40' },
];

const NON_PUBLISHING_PLATFORMS = new Set(['gmail', 'google_calendar', 'google_drive']);
const COMPOSER_DRAFT_KEY = 'pulsesocial_composer_draft';

function defaultScheduledDateTime(): string {
  const d = new Date();
  d.setHours(d.getHours() + 2, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ComposerModal({
  isOpen,
  onClose,
  accounts: initialAccounts,
  onSavePost,
  editingPost,
  onUpdatePost,
}: ComposerModalProps) {
  const [availableAccounts, setAvailableAccounts] = useState<SocialAccount[]>(
    initialAccounts.filter((a) => !NON_PUBLISHING_PLATFORMS.has(String(a.platform).toLowerCase()))
  );
  const [isLoadingAccounts, setIsLoadingAccounts] = useState<boolean>(true);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [content, setContent] = useState('');
  const [firstComment, setFirstComment] = useState('');
  const [postType, setPostType] = useState<PostType>('post');
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [mediaInput, setMediaInput] = useState('');
  const [scheduledDate, setScheduledDate] = useState<string>(defaultScheduledDateTime);
  const [activePreviewPlatform, setActivePreviewPlatform] = useState<SocialPlatform>('instagram');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // AI Assistant States (Text / Captions)
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiTone, setAiTone] = useState<'b2b_expert' | 'b2c_engaging' | 'conversational_direct'>('b2c_engaging');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // File Upload State
  const fileInputRef = useRef<HTMLInputElement>(null);
  const leftPanelRef = useRef<HTMLDivElement>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Studio Motion Design & Presets Drawer State
  const [aiVisualOpen, setAiVisualOpen] = useState(false);
  const [aiVisualTab, setAiVisualTab] = useState<'motion' | 'presets'>('motion');
  const [isExportingPreset, setIsExportingPreset] = useState(false);

  // Populate state when editingPost changes or restore draft for new post
  useEffect(() => {
    if (!isOpen) return;
    setValidationError(null);

    if (editingPost) {
      setContent(editingPost.content || '');
      setFirstComment(editingPost.first_comment || '');
      setPostType(editingPost.post_type || 'post');
      setMediaUrls(editingPost.media_urls || []);
      if (editingPost.scheduled_for) {
        try {
          const d = new Date(editingPost.scheduled_for);
          if (!isNaN(d.getTime())) {
            const pad = (n: number) => String(n).padStart(2, '0');
            setScheduledDate(
              `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
            );
          }
        } catch {
          // ignore
        }
      }
      if (editingPost.target_accounts && editingPost.target_accounts.length > 0) {
        setSelectedAccounts(editingPost.target_accounts);
        const firstPlanned = editingPost.target_accounts.find((t) => t.startsWith('platform:'));
        if (firstPlanned) {
          setActivePreviewPlatform(firstPlanned.replace('platform:', '') as SocialPlatform);
        } else if (editingPost.target_platforms && editingPost.target_platforms.length > 0) {
          setActivePreviewPlatform(editingPost.target_platforms[0] as SocialPlatform);
        }
      } else if (editingPost.target_platforms && editingPost.target_platforms.length > 0) {
        setSelectedAccounts(editingPost.target_platforms.map((p) => `platform:${p}`));
        setActivePreviewPlatform(editingPost.target_platforms[0] as SocialPlatform);
      } else {
        setSelectedAccounts([]);
      }
    } else {
      try {
        const rawDraft = sessionStorage.getItem(COMPOSER_DRAFT_KEY);
        if (rawDraft) {
          const draft = JSON.parse(rawDraft);
          if (typeof draft.content === 'string') setContent(draft.content);
          if (typeof draft.firstComment === 'string') setFirstComment(draft.firstComment);
          if (draft.postType) setPostType(draft.postType);
          if (Array.isArray(draft.mediaUrls)) setMediaUrls(draft.mediaUrls);
          if (Array.isArray(draft.selectedAccounts) && draft.selectedAccounts.length > 0) {
            setSelectedAccounts(draft.selectedAccounts);
          }
          if (typeof draft.scheduledDate === 'string' && draft.scheduledDate) {
            setScheduledDate(draft.scheduledDate);
          }
          return;
        }
      } catch {
        // ignore draft parse errors
      }
      setContent('');
      setFirstComment('');
      setPostType('post');
      setMediaUrls([]);
      setScheduledDate(defaultScheduledDateTime());
    }
  }, [editingPost, isOpen]);

  // Persist draft in sessionStorage across refreshes (for new posts only)
  useEffect(() => {
    if (!isOpen || editingPost) return;
    try {
      sessionStorage.setItem(
        COMPOSER_DRAFT_KEY,
        JSON.stringify({
          content,
          firstComment,
          postType,
          mediaUrls,
          selectedAccounts,
          scheduledDate,
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [isOpen, editingPost, content, firstComment, postType, mediaUrls, selectedAccounts, scheduledDate]);

  // Sync real publishing social accounts (excluding gmail)
  useEffect(() => {
    const loadAccounts = async () => {
      setIsLoadingAccounts(true);
      try {
        const res = await fetch('/api/social/connect', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          const filtered: SocialAccount[] = Array.isArray(data.accounts)
            ? data.accounts.filter(
                (a: SocialAccount) => !NON_PUBLISHING_PLATFORMS.has(String(a.platform).toLowerCase())
              )
            : [];
          setAvailableAccounts(filtered);
          const connectedIds = new Set(filtered.map((a) => a.id));
          setSelectedAccounts((prev) => {
            const nextSet = new Set<string>();
            let changed = false;

            for (const item of prev) {
              if (item.startsWith('platform:')) {
                const plat = item.slice('platform:'.length);
                const matchingAcc = filtered.find((a) => a.platform === plat);
                if (matchingAcc) {
                  nextSet.add(matchingAcc.id);
                  changed = true;
                } else {
                  nextSet.add(item);
                }
              } else if (connectedIds.has(item)) {
                nextSet.add(item);
              } else {
                // Stale/deleted UUID from sessionStorage draft or legacy post
                changed = true;
              }
            }

            if (nextSet.size === 0 && editingPost?.target_platforms?.length) {
              for (const plat of editingPost.target_platforms) {
                const matchingAcc = filtered.find((a) => a.platform === plat);
                nextSet.add(matchingAcc ? matchingAcc.id : `platform:${plat}`);
              }
              changed = true;
            }

            if (nextSet.size === 0 && !editingPost && filtered.length > 0) {
              nextSet.add(filtered[0].id);
              setActivePreviewPlatform(filtered[0].platform);
              changed = true;
            }

            return changed ? Array.from(nextSet) : prev;
          });
          return;
        }
      } catch {
        console.warn('Could not load accounts from /api/social/connect');
      } finally {
        setIsLoadingAccounts(false);
      }

      const fallbackAccs = initialAccounts.filter(
        (a) => !NON_PUBLISHING_PLATFORMS.has(String(a.platform).toLowerCase())
      );
      if (fallbackAccs.length > 0) {
        setAvailableAccounts(fallbackAccs);
        if (selectedAccounts.length === 0 && !editingPost) {
          setSelectedAccounts([fallbackAccs[0].id]);
          setActivePreviewPlatform(fallbackAccs[0].platform);
        }
      }
    };

    if (isOpen) {
      loadAccounts();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, editingPost]);

  if (!isOpen) return null;

  const toggleAccount = (id: string) => {
    if (validationError) setValidationError(null);
    if (selectedAccounts.includes(id)) {
      setSelectedAccounts(selectedAccounts.filter((a) => a !== id));
    } else {
      setSelectedAccounts([...selectedAccounts, id]);
      const acc = availableAccounts.find((a) => a.id === id);
      if (acc) {
        setActivePreviewPlatform(acc.platform);
      } else if (id.startsWith('platform:')) {
        setActivePreviewPlatform(id.replace('platform:', '') as SocialPlatform);
      }
    }
  };

  const isPlatformSelected = (platform: SocialPlatform): boolean => {
    const connectedForPlat = availableAccounts.filter((a) => a.platform === platform);
    if (connectedForPlat.some((a) => selectedAccounts.includes(a.id))) return true;
    return selectedAccounts.includes(`platform:${platform}`);
  };

  const togglePlatformTarget = (platform: SocialPlatform) => {
    if (validationError) setValidationError(null);
    setActivePreviewPlatform(platform);

    const connectedForPlat = availableAccounts.filter((a) => a.platform === platform);
    if (connectedForPlat.length > 0) {
      const connectedIds = connectedForPlat.map((a) => a.id);
      const anySelected = connectedIds.some((id) => selectedAccounts.includes(id));
      if (anySelected) {
        setSelectedAccounts((prev) => prev.filter((id) => !connectedIds.includes(id)));
      } else {
        setSelectedAccounts((prev) => Array.from(new Set([...prev, connectedIds[0]])));
      }
      return;
    }

    const virtualKey = `platform:${platform}`;
    if (selectedAccounts.includes(virtualKey)) {
      setSelectedAccounts((prev) => prev.filter((id) => id !== virtualKey));
    } else {
      setSelectedAccounts((prev) => [...prev, virtualKey]);
    }
  };

  const handleResetDraft = () => {
    setContent('');
    setFirstComment('');
    setPostType('post');
    setMediaUrls([]);
    setMediaInput('');
    setScheduledDate(defaultScheduledDateTime());
    setValidationError(null);
    try {
      sessionStorage.removeItem(COMPOSER_DRAFT_KEY);
    } catch {
      // ignore
    }
  };

  const handleApplyOptimalTime = () => {
    const currentDatePart = scheduledDate.includes('T')
      ? scheduledDate.split('T')[0]
      : new Date().toISOString().slice(0, 10);
    setScheduledDate(`${currentDatePart}T18:30`);
  };

  const handleAddMedia = () => {
    const trimmed = mediaInput.trim();
    if (!trimmed) return;

    if (trimmed.startsWith('/uploads/') || trimmed.startsWith('/flyers/') || trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      try {
        if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
          new URL(trimmed);
        }
        setMediaUrls([...mediaUrls, trimmed]);
        setMediaInput('');
        setUploadError(null);
      } catch {
        setUploadError('URL média invalide. Veuillez entrer une URL valide commençant par https://');
      }
    } else {
      setUploadError('URL média non autorisée. Utilisez un lien HTTPS ou importez un fichier.');
    }
  };

  // Upload handler: try /api/upload first, fall back cleanly to FileReader Data URL
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsUploading(true);
    setUploadError(null);

    const newUrls: string[] = [];
    for (let i = 0; i < files.length; i++) {
      let file = files[i];
      let uploadedUrl: string | null = null;

      // Convert WebP images to JPEG client-side so LinkedIn/Meta/X always accept them
      if (file.type === 'image/webp' && typeof document !== 'undefined') {
        try {
          const objectUrl = URL.createObjectURL(file);
          const convertedFile = await new Promise<File | null>((resolve) => {
            const img = new Image();
            img.onload = () => {
              try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                  URL.revokeObjectURL(objectUrl);
                  resolve(null);
                  return;
                }
                ctx.fillStyle = '#FFFFFF';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0);
                canvas.toBlob(
                  (blob) => {
                    URL.revokeObjectURL(objectUrl);
                    if (!blob) {
                      resolve(null);
                      return;
                    }
                    const nextName = file.name.replace(/\.webp$/i, '') + '.jpg';
                    resolve(new File([blob], nextName, { type: 'image/jpeg' }));
                  },
                  'image/jpeg',
                  0.92
                );
              } catch {
                URL.revokeObjectURL(objectUrl);
                resolve(null);
              }
            };
            img.onerror = () => {
              URL.revokeObjectURL(objectUrl);
              resolve(null);
            };
            img.src = objectUrl;
          });
          if (convertedFile) file = convertedFile;
        } catch {
          // Server-side sharp will also normalize WebP safely
        }
      }

      try {
        const formData = new FormData();
        formData.append('file', file);
        const res = await fetch('/api/upload', {
          method: 'POST',
          body: formData,
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.url) uploadedUrl = data.url;
        } else if (res.status === 400) {
          const err = await res.json().catch(() => ({}));
          setUploadError(err.error || 'Format ou taille de fichier non supporté.');
          continue;
        }
      } catch {
        // fallback to FileReader
      }

      if (!uploadedUrl) {
        uploadedUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = (ev) => resolve((ev.target?.result as string) || null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(file);
        });
      }

      if (uploadedUrl) {
        newUrls.push(uploadedUrl);
      }
    }

    if (newUrls.length > 0) {
      setMediaUrls((prev) => [...prev, ...newUrls]);
    }
    setIsUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSelectPreset = async (preset: CuratedFlyerPreset) => {
    setIsExportingPreset(true);
    try {
      const compositeUrl = await renderFlyerCompositeToDataUrl({
        imageUrl: preset.imageUrl,
        headline: preset.headline,
        subtitle: preset.subtitle,
        badge: preset.badge,
        cta: preset.cta,
        ratio: preset.ratio,
        position: 'bottom',
        accentColor: preset.accentColor,
      });
      setMediaUrls((prev) => [...prev, compositeUrl]);
      setAiVisualOpen(false);
    } catch {
      setMediaUrls((prev) => [...prev, preset.imageUrl]);
      setAiVisualOpen(false);
    } finally {
      setIsExportingPreset(false);
    }
  };

  // AI Caption Generator
  const handleGenerateAi = async () => {
    if (!aiPrompt.trim()) return;
    setAiLoading(true);
    setAiError(null);

    try {
      const res = await fetch('/api/ai/generate-caption', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: aiPrompt,
          tone: aiTone === 'b2b_expert' ? 'professional' : aiTone === 'b2c_engaging' ? 'engaging' : 'storytelling',
          platforms: [activePreviewPlatform],
          includeHashtags: true,
          includeEmojis: true,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.caption) {
          setContent(data.caption);
          if (data.hashtags && data.hashtags.length > 0) {
            setFirstComment(data.hashtags.join(' '));
          }
          setAiLoading(false);
          setAiDrawerOpen(false);
          setAiError(null);
          return;
        }
      } else {
        const errData = await res.json().catch(() => ({}));
        setAiError(errData.error || 'Génération indisponible. Utilisation du modèle local.');
      }
    } catch {
      setAiError('Connexion IA indisponible. Utilisation du modèle local.');
    }

    const isB2B = aiTone === 'b2b_expert';
    const isConversational = aiTone === 'conversational_direct';
    const hook = isB2B
      ? `💡 Stratégie & Croissance : Comment optimiser vos résultats sur ${aiPrompt.trim()} ?`
      : isConversational
        ? `👋 Petite question pour votre activité : Que pensez-vous de ${aiPrompt.trim()} ?`
        : `🔥 Nouveauté exclusive : Tout ce que vous devez savoir sur ${aiPrompt.trim()} !`;

    const body =
      `Dans un marché où l'attention client est primordiale, voici 3 leviers immédiatement actionnables :\n\n` +
      `1️⃣ Un gain de visibilité immédiat sur vos canaux prioritaires.\n` +
      `2️⃣ Une approche relationnelle orientée conversion et confiance.\n` +
      `3️⃣ Une méthodologie reproductible pour fidéliser votre audience.`;

    const cta = isB2B
      ? `👇 Commentez INFOS ou DEVIS ci-dessous pour recevoir notre dossier complet et échanger en message privé !`
      : `👇 Commentez TARIF ou COMMANDE en commentaire pour recevoir les détails en DM dès maintenant ! 📩`;

    const cleanTag = aiPrompt.trim().replace(/[^a-zA-Z0-9]/g, '').slice(0, 15) || 'business';
    const hashtags = `#${cleanTag} #socialselling #croissance #pulsesocial #cm`;

    setContent(`${hook}\n\n${body}\n\n${cta}`);
    setFirstComment(hashtags);
    setAiLoading(false);
    setAiDrawerOpen(false);
  };

  const handlePublishOrSchedule = async (isImmediate: boolean) => {
    setValidationError(null);

    if (!content.trim()) {
      setValidationError('La légende du post est obligatoire. Veuillez saisir un texte avant de programmer.');
      leftPanelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (selectedAccounts.length === 0) {
      setValidationError('Veuillez sélectionner au moins un réseau social cible (ex : Facebook, TikTok, Instagram...).');
      leftPanelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const parsedSchedule = new Date(scheduledDate);
    if (!isImmediate && isNaN(parsedSchedule.getTime())) {
      setValidationError('Veuillez choisir une date et une heure de publication valides.');
      leftPanelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setIsSubmitting(true);
    try {
      if (editingPost && onUpdatePost) {
        const result = await onUpdatePost({
          ...editingPost,
          content,
          post_type: postType,
          media_urls: mediaUrls,
          status: isImmediate ? 'published' : editingPost.status || 'scheduled',
          scheduled_for: isImmediate ? new Date().toISOString() : parsedSchedule.toISOString(),
          published_at: isImmediate ? new Date().toISOString() : editingPost.published_at,
          first_comment: firstComment.trim() ? firstComment.trim() : undefined,
          target_accounts: selectedAccounts,
        });
        if (result && typeof result === 'object' && result.publishFailed) {
          setValidationError(result.error || 'Échec de publication sur le réseau cible.');
          leftPanelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }
        onClose();
        return;
      }

      const resolvedWorkspaceId =
        availableAccounts[0]?.workspace_id ||
        editingPost?.workspace_id ||
        '00000000-0000-0000-0000-000000000000';

      const saveResult = await onSavePost({
        workspace_id: resolvedWorkspaceId,
        author_name: 'Lead Community Manager',
        content,
        post_type: postType,
        media_urls: mediaUrls,
        status: isImmediate ? 'published' : 'scheduled',
        scheduled_for: isImmediate ? new Date().toISOString() : parsedSchedule.toISOString(),
        published_at: isImmediate ? new Date().toISOString() : undefined,
        first_comment: firstComment.trim() ? firstComment.trim() : undefined,
        target_accounts: selectedAccounts,
        tags: ['PulseSocial Sync'],
      });

      if (saveResult && typeof saveResult === 'object' && saveResult.publishFailed) {
        setValidationError(saveResult.error || 'Échec de publication sur le réseau cible.');
        leftPanelRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      try {
        sessionStorage.removeItem(COMPOSER_DRAFT_KEY);
      } catch {
        // ignore
      }
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Erreur lors de l’enregistrement de la publication';
      setValidationError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isVideoUrl = (url: string) => {
    return (
      url.endsWith('.mp4') ||
      url.endsWith('.webm') ||
      url.endsWith('.mov') ||
      url.includes('/uploads/video-') ||
      url.startsWith('data:video/')
    );
  };

  const isTwitterSelected = isPlatformSelected('twitter');
  const twitterCharsLeft = 280 - content.length;

  // Match active preview account metadata
  const previewAccount =
    availableAccounts.find((a) => a.platform === activePreviewPlatform && selectedAccounts.includes(a.id)) ||
    availableAccounts.find((a) => a.platform === activePreviewPlatform);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="w-full max-w-5xl bg-slate-900 text-slate-100 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950/70">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-violet-600/20 text-violet-400 flex items-center justify-center border border-violet-500/30">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-base text-white leading-tight">
                {editingPost ? 'Modifier la publication' : 'Compositeur Multi-Réseaux PulseSocial'}
              </h3>
              <p className="text-xs text-slate-400">
                {editingPost
                  ? 'Modifiez le texte, médias, date et réseaux cibles de votre post.'
                  : 'Sélectionnez vos réseaux, créez en Motion Design HD et programmez en simultané.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!editingPost && (
              <button
                type="button"
                onClick={handleResetDraft}
                title="Réinitialiser le brouillon"
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-slate-400 hover:text-white hover:bg-slate-800 flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Réinitialiser</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body: Split view Editor & Live Device Simulator */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-y-auto">
          {/* LEFT: Composer Controls */}
          <div ref={leftPanelRef} className="lg:col-span-7 p-6 space-y-5 border-r border-slate-800 overflow-y-auto">
            {validationError && (
              <div
                className="p-3.5 rounded-2xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2.5 animate-in fade-in"
                role="alert"
              >
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="font-semibold">{validationError}</span>
              </div>
            )}

            {/* 1. Target Networks & Connected Social Accounts */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="block text-xs font-semibold text-slate-200">
                  1. Sélectionner les réseaux cibles :
                </label>
                <Link
                  href="/settings?tab=oauth"
                  onClick={onClose}
                  className="text-[11px] font-semibold text-violet-400 hover:text-violet-300 inline-flex items-center gap-1"
                >
                  <Link2 className="w-3 h-3" />
                  <span>Connecter un compte social →</span>
                </Link>
              </div>

              {/* Connected social accounts list (never shows Gmail) */}
              {isLoadingAccounts ? (
                <div className="flex items-center gap-2">
                  <div className="w-32 h-8 rounded-xl bg-slate-800/80 animate-pulse border border-slate-700/50" />
                  <div className="w-28 h-8 rounded-xl bg-slate-800/80 animate-pulse border border-slate-700/50" />
                </div>
              ) : availableAccounts.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {availableAccounts.map((acc) => {
                    const isSelected = selectedAccounts.includes(acc.id);
                    const platLabel = acc.platform === 'twitter' ? 'X' : acc.platform;
                    return (
                      <button
                        key={acc.id}
                        type="button"
                        onClick={() => toggleAccount(acc.id)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-violet-950/70 border-violet-500 text-violet-200 shadow-sm'
                            : 'bg-slate-800/80 border-slate-700 text-slate-300 opacity-80 hover:opacity-100 hover:bg-slate-800'
                        }`}
                      >
                        <Avatar
                          src={acc.avatar_url}
                          name={acc.account_name || acc.username}
                          size={16}
                          className="w-4 h-4 rounded-full object-cover shrink-0"
                        />
                        <span className="text-[9px] uppercase font-extrabold px-1.5 py-0.5 rounded bg-slate-950/70 text-violet-300 border border-violet-500/30">
                          {platLabel}
                        </span>
                        <span className="truncate max-w-[140px]">
                          {acc.account_name || acc.username}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-violet-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 rounded-xl px-3 py-2">
                  Aucun compte OAuth social connecté pour l&apos;instant — sélectionnez ci-dessous les réseaux cibles pour préparer et programmer votre publication :
                </p>
              )}

              {/* Direct Platform Target Selector (always interactive for Facebook, TikTok, Instagram, etc.) */}
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {PUBLISHING_PLATFORMS.map((plat) => {
                  const selected = isPlatformSelected(plat.id);
                  const hasConnected = availableAccounts.some((a) => a.platform === plat.id);
                  return (
                    <button
                      key={plat.id}
                      type="button"
                      data-testid={`target-platform-${plat.id}`}
                      onClick={() => togglePlatformTarget(plat.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                        selected
                          ? `${plat.badgeClass} ring-1 ring-white/30 shadow-sm`
                          : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:text-white hover:border-slate-600'
                      }`}
                    >
                      <span>{plat.label}</span>
                      {!hasConnected && selected && (
                        <span className="text-[9px] opacity-80">(Planifié)</span>
                      )}
                      {selected && <Check className="w-3 h-3" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Post Format Selector */}
            <div className="flex items-center gap-2 pt-1 flex-wrap">
              <span className="text-xs font-semibold text-slate-300">Format :</span>
              {(['post', 'reel', 'story', 'carousel'] as PostType[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setPostType(fmt)}
                  className={`px-2.5 py-1 text-xs rounded-lg font-medium capitalize transition-colors cursor-pointer ${
                    postType === fmt
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-300 bg-slate-800 hover:bg-slate-700'
                  }`}
                >
                  {fmt}
                </button>
              ))}
            </div>

            {/* AI Assistant Banner (Text / Caption) */}
            <div className="bg-gradient-to-r from-violet-950/50 via-purple-950/40 to-slate-900 border border-violet-500/30 rounded-2xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-violet-300 flex items-center gap-1.5">
                  <Wand2 className="w-3.5 h-3.5 text-violet-400" />
                  Rédacteur IA Gemini (Légendes &amp; Hashtags)
                </span>
                <button
                  type="button"
                  onClick={() => setAiDrawerOpen(!aiDrawerOpen)}
                  className="text-xs text-violet-400 hover:text-violet-300 font-semibold cursor-pointer hover:underline"
                >
                  {aiDrawerOpen ? 'Fermer' : 'Rédiger avec Gemini →'}
                </button>
              </div>

              {aiDrawerOpen && (
                <div className="space-y-2.5 pt-2 animate-in fade-in">
                  <input
                    type="text"
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder="Ex: Lancement de notre nouvelle offre avec appel à l'action pour commander..."
                    className="w-full px-3 py-2.5 text-xs rounded-xl border border-violet-500/30 bg-slate-950 text-white focus:outline-none focus:border-violet-400"
                  />
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <select
                      value={aiTone}
                      onChange={(e) => setAiTone(e.target.value as typeof aiTone)}
                      className="px-2.5 py-2 text-xs rounded-xl border border-violet-500/30 bg-slate-950 text-slate-200 focus:outline-none"
                    >
                      <option value="b2b_expert">💼 Professionnel &amp; Expert B2B (LinkedIn)</option>
                      <option value="b2c_engaging">⚡ Dynamique &amp; Engageant B2C (Instagram / TikTok)</option>
                      <option value="conversational_direct">💬 Conversationnel &amp; Direct (Facebook / WhatsApp)</option>
                    </select>

                    <button
                      type="button"
                      onClick={handleGenerateAi}
                      disabled={aiLoading || !aiPrompt.trim()}
                      className="flex-1 py-2 px-3 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-md shadow-violet-600/30"
                    >
                      {aiLoading ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Rédaction par Gemini...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Générer Texte IA</span>
                        </>
                      )}
                    </button>
                  </div>
                  {aiError && (
                    <div className="flex items-center gap-1.5 text-xs text-rose-400 bg-rose-950/40 border border-rose-800/40 p-2 rounded-xl">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{aiError}</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Content Textarea */}
            <div>
              <div className="flex items-center justify-between text-xs text-slate-400 mb-1.5">
                <label className="font-semibold text-slate-200">
                  Légende du post :
                </label>
                {isTwitterSelected && (
                  <span className={`font-semibold ${twitterCharsLeft < 0 ? 'text-red-400' : 'text-slate-400'}`}>
                    X : {twitterCharsLeft} car. restants
                  </span>
                )}
              </div>
              <textarea
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                rows={4}
                placeholder="Rédigez votre message captivant ici ou utilisez le Rédacteur IA..."
                className="w-full p-3.5 text-xs rounded-2xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 leading-relaxed transition-all font-sans"
              />
            </div>

            {/* First Comment field */}
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1 flex items-center gap-1">
                <Hash className="w-3.5 h-3.5 text-slate-400" />
                Premier commentaire automatique (Hashtags) :
              </label>
              <input
                type="text"
                value={firstComment}
                onChange={(e) => setFirstComment(e.target.value)}
                placeholder="#marketing #pulsesocial #growth #business"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500"
              />
            </div>

            {/* MEDIA SECTION: Upload, Motion Design Studio, and URL input */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-violet-400" />
                  Médias &amp; Studio Motion Design :
                </label>
                <span className="text-[10px] text-slate-400">
                  PNG, JPG, WebP, MP4, WebM
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                <input
                  type="file"
                  ref={fileInputRef}
                  onChange={handleFileUpload}
                  accept="image/*,video/*"
                  multiple
                  className="hidden"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isUploading}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-md shadow-violet-600/20 transition-all cursor-pointer disabled:opacity-50"
                >
                  {isUploading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Upload en cours...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-3.5 h-3.5" />
                      <span>Importer Photos / Vidéos</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setAiVisualOpen(!aiVisualOpen)}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white text-xs font-bold shadow-md shadow-pink-600/20 transition-all cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>{aiVisualOpen ? 'Fermer Studio Motion IA' : 'Studio Motion Design & IA'}</span>
                </button>
              </div>

              {uploadError && (
                <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{uploadError}</span>
                </div>
              )}

              {/* STUDIO MOTION DESIGN & CURATED PRESETS DRAWER */}
              {aiVisualOpen && (
                <div className="space-y-3 animate-in fade-in">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setAiVisualTab('motion')}
                      className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                        aiVisualTab === 'motion'
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>Motion Design &amp; API Sur Mesure</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiVisualTab('presets')}
                      className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                        aiVisualTab === 'presets'
                          ? 'bg-purple-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Modèles Flyer Prêts (0$)</span>
                    </button>
                  </div>

                  {aiVisualTab === 'motion' ? (
                    <MotionStudioPanel
                      compact
                      platform={activePreviewPlatform}
                      initialPrompt={content.slice(0, 140)}
                      onClose={() => setAiVisualOpen(false)}
                      onAttachMedia={(url, meta) => {
                        setMediaUrls((prev) => [...prev, url]);
                        if (meta?.isVideo && postType === 'post') {
                          setPostType('reel');
                        }
                        setAiVisualOpen(false);
                      }}
                    />
                  ) : (
                    <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                      <p className="text-[11px] text-slate-300 font-semibold">
                        Cliquez sur un modèle pour l&apos;ajouter directement au post :
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
                        {CURATED_FLYER_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            disabled={isExportingPreset}
                            onClick={() => handleSelectPreset(preset)}
                            className="group text-left p-2 rounded-xl bg-slate-900 border border-white/10 hover:border-indigo-400 transition-all cursor-pointer disabled:opacity-50"
                          >
                            <div className="w-full h-16 rounded-lg overflow-hidden mb-1.5 relative">
                              <img
                                src={preset.imageUrl}
                                alt={preset.title}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                              <span
                                className="absolute top-1 left-1 px-1.5 py-0.5 rounded text-[8px] font-bold text-white shadow"
                                style={{ backgroundColor: preset.accentColor }}
                              >
                                {preset.badge}
                              </span>
                            </div>
                            <p className="text-[10px] font-bold text-white truncate">{preset.title}</p>
                            <p className="text-[9px] text-slate-400 truncate">{preset.category}</p>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* URL input */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={mediaInput}
                  onChange={(e) => setMediaInput(e.target.value)}
                  placeholder="Ou collez directement l'URL HTTPS d'une image/vidéo..."
                  className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-700 bg-slate-800/50 text-white focus:outline-none focus:ring-2 focus:ring-violet-500/20"
                />
                <button
                  type="button"
                  onClick={handleAddMedia}
                  className="px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-600 text-xs font-semibold text-white transition-colors cursor-pointer"
                >
                  Ajouter
                </button>
              </div>

              {/* Media Thumbnails List */}
              {mediaUrls.length > 0 && (
                <div className="flex gap-2.5 mt-2 overflow-x-auto pb-1">
                  {mediaUrls.map((url, idx) => {
                    const isVid = isVideoUrl(url);
                    return (
                      <div key={idx} className="relative group w-16 h-16 rounded-xl overflow-hidden border border-slate-700 bg-black shrink-0 shadow-sm">
                        {isVid ? (
                          <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-violet-400">
                            <Film className="w-6 h-6" />
                            <span className="text-[8px] font-bold uppercase mt-0.5">Vidéo</span>
                          </div>
                        ) : (
                          <img src={url} alt="Media" className="w-full h-full object-cover" />
                        )}
                        <button
                          type="button"
                          onClick={() => setMediaUrls(mediaUrls.filter((_, i) => i !== idx))}
                          className="absolute inset-0 bg-black/60 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-xs cursor-pointer"
                        >
                          <X className="w-4 h-4 text-red-400" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Date & Time Picker */}
            <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <Calendar className="w-4 h-4 text-violet-400 shrink-0" />
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-0.5">
                    Date et heure de publication :
                  </label>
                  <input
                    type="datetime-local"
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="px-3 py-1.5 text-xs rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleApplyOptimalTime}
                className="text-right px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 transition-colors cursor-pointer"
                title="Appliquer l'heure optimale 18:30"
              >
                <span className="text-[10px] text-emerald-400 font-bold block">
                  ⚡ Appliquer heure optimale
                </span>
                <span className="text-[10px] text-slate-300">18:30 (Pic d&apos;audience)</span>
              </button>
            </div>
          </div>

          {/* RIGHT: Live Platform Preview Simulator */}
          <div className="lg:col-span-5 p-6 bg-slate-950/60 flex flex-col items-center overflow-y-auto border-l border-slate-800/60">
            <div className="flex items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-2xl mb-3 shadow-sm flex-wrap justify-center">
              {(['instagram', 'linkedin', 'twitter', 'tiktok', 'facebook', 'pinterest'] as SocialPlatform[]).map(
                (p) => {
                  const targeted = isPlatformSelected(p);
                  return (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setActivePreviewPlatform(p)}
                      className={`px-2.5 py-1 rounded-xl text-xs font-semibold capitalize transition-all cursor-pointer flex items-center gap-1 ${
                        activePreviewPlatform === p
                          ? 'bg-violet-600 text-white shadow-md shadow-violet-600/30'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <span>{p === 'twitter' ? 'X' : p}</span>
                      {targeted && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />}
                    </button>
                  );
                }
              )}
            </div>

            <div className="mb-3">
              <button
                type="button"
                onClick={() => togglePlatformTarget(activePreviewPlatform)}
                className={`px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  isPlatformSelected(activePreviewPlatform)
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:border-violet-500'
                }`}
              >
                {isPlatformSelected(activePreviewPlatform) ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Réseau ciblé ({activePreviewPlatform === 'twitter' ? 'X' : activePreviewPlatform})</span>
                  </>
                ) : (
                  <span>+ Cibler {activePreviewPlatform === 'twitter' ? 'X' : activePreviewPlatform} pour ce post</span>
                )}
              </button>
            </div>

            <PlatformPreview
              platform={activePreviewPlatform}
              content={content}
              mediaUrls={mediaUrls}
              firstComment={firstComment}
              accountName={previewAccount?.account_name || 'PulseSocial Studio'}
              username={previewAccount?.username || '@pulsesocial.app'}
              avatarUrl={previewAccount?.avatar_url}
            />
          </div>
        </div>

        {/* Footer validation banner */}
        {validationError && (
          <div
            role="alert"
            className="px-6 py-3 bg-rose-950/90 border-t border-rose-500/40 text-rose-100 text-xs flex items-center justify-between gap-3 flex-wrap"
          >
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{validationError}</span>
            </div>
            {availableAccounts.length === 0 && (
              <Link
                href="/settings?tab=oauth"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-white text-rose-900 font-bold text-[11px] hover:bg-rose-50 transition-colors shrink-0"
              >
                Connecter un compte →
              </Link>
            )}
          </div>
        )}

        {/* Modal Footer Actions */}
        <div className="px-6 py-4 border-t border-slate-800 bg-slate-950/90 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            Annuler
          </button>

          <div className="flex items-center gap-3">
            {(!editingPost || editingPost.status !== 'published') && (
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => handlePublishOrSchedule(true)}
                className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transition-all shadow-md shadow-emerald-600/20 cursor-pointer"
              >
                {isSubmitting ? 'Publication...' : 'Publier maintenant'}
              </button>
            )}
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => handlePublishOrSchedule(false)}
              className="flex items-center gap-2 px-5 py-2 text-xs font-semibold text-white bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-lg shadow-violet-600/30 active:scale-95 transition-all cursor-pointer"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : editingPost ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Clock className="w-3.5 h-3.5" />
              )}
              <span>
                {isSubmitting
                  ? 'Enregistrement en cours...'
                  : editingPost
                    ? 'Enregistrer les modifications'
                    : 'Programmer le Post'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
