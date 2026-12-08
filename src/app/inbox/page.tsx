'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { InboxConversation, InboxMessage, SocialPlatform } from '@/lib/types';
import { Avatar } from '@/components/Avatar';
import { FormattedDate } from '@/components/FormattedDate';
import { buildUrlWithParams } from '@/lib/usePersistentState';
import {
  Inbox,
  Send,
  Sparkles,
  Search,
  Clock,
  Wand2,
  CheckCircle2,
  Flame,
  CreditCard,
  Calendar,
  Copy,
  Briefcase,
  Plus,
  ShieldCheck,
  Check,
  AlertCircle,
  Archive,
  MailOpen,
  ArrowLeft,
  MessageSquare,
  Loader2,
  KeyRound,
} from 'lucide-react';

const INITIAL_DEMO_CONVERSATIONS: InboxConversation[] = [
  {
    id: 'conv-1',
    workspace_id: 'default',
    social_account_id: 'wa-1',
    platform: 'whatsapp',
    customer_name: 'Amadou Diallo',
    customer_username: '+225 07 48 12 90 33',
    customer_avatar_url: '/logo.svg',
    status: 'open',
    sentiment: 'positive',
    tags: ['Achat Immédiat', 'Wave'],
    last_message_preview:
      'Bonjour, je veux commander 3 packs de votre offre Pro avec livraison à Plateau. Comment je paie par Wave ?',
    last_message_at: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
    unread_count: 1,
    lead_score: 94,
    intent: 'hot_lead',
    deal_value: 150000,
    phone: '+2250748129033',
    window_expires_at: new Date(Date.now() + 1000 * 60 * 60 * 18).toISOString(),
  },
  {
    id: 'conv-2',
    workspace_id: 'default',
    social_account_id: 'li-1',
    platform: 'linkedin',
    customer_name: 'Sarah Bamba',
    customer_username: 'sarah-bamba-cmo',
    customer_avatar_url: '/logo.svg',
    status: 'open',
    sentiment: 'positive',
    tags: ['B2B Décideur', 'Corporate'],
    last_message_preview:
      'Bonjour, nous cherchons une agence pour piloter les comptes de notre groupe agroalimentaire. Avez-vous une plaquette tarifaire ?',
    last_message_at: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    unread_count: 1,
    lead_score: 88,
    intent: 'b2b_decision_maker',
    deal_value: 350000,
    phone: '+2250501223344',
  },
  {
    id: 'conv-3',
    workspace_id: 'default',
    social_account_id: 'ig-1',
    platform: 'instagram',
    customer_name: 'Kevin Koffi',
    customer_username: '@kevin.koffi_ci',
    customer_avatar_url: '/logo.svg',
    status: 'open',
    sentiment: 'neutral',
    tags: ['Commande B2C', 'Instagram'],
    last_message_preview: 'Prix du polo noir taille L svp ? Vous livrez à Yopougon dès demain ?',
    last_message_at: new Date(Date.now() - 1000 * 60 * 240).toISOString(),
    unread_count: 0,
    lead_score: 79,
    intent: 'b2c_order',
    deal_value: 45000,
    phone: '+2250102030405',
    window_expires_at: new Date(Date.now() + 1000 * 60 * 60 * 11).toISOString(),
  },
  {
    id: 'conv-4',
    workspace_id: 'default',
    social_account_id: 'tk-1',
    platform: 'tiktok',
    customer_name: 'Aïssata Touré',
    customer_username: '@aissata_style',
    customer_avatar_url: '/logo.svg',
    status: 'open',
    sentiment: 'positive',
    tags: ['Tendance TikTok'],
    last_message_preview:
      "J'ai vu votre vidéo démo, la qualité a l'air top ! C'est disponible tout de suite ?",
    last_message_at: new Date(Date.now() - 1000 * 60 * 360).toISOString(),
    unread_count: 0,
    lead_score: 65,
    intent: 'hot_lead',
    deal_value: 25000,
  },
];

const INITIAL_DEMO_MESSAGES: Record<string, InboxMessage[]> = {
  'conv-1': [
    {
      id: 'm-1-1',
      conversation_id: 'conv-1',
      direction: 'inbound',
      message_type: 'dm',
      content:
        "Bonjour ! J'ai vu votre publication sur le pack entreprise avec les outils d'automatisation.",
      created_at: new Date(Date.now() - 1000 * 60 * 40).toISOString(),
    },
    {
      id: 'm-1-2',
      conversation_id: 'conv-1',
      direction: 'inbound',
      message_type: 'dm',
      content:
        'Bonjour, je veux commander 3 packs de votre offre Pro avec livraison à Plateau. Comment je paie par Wave ?',
      created_at: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
    },
  ],
  'conv-2': [
    {
      id: 'm-2-1',
      conversation_id: 'conv-2',
      direction: 'inbound',
      message_type: 'dm',
      content:
        'Bonjour, nous cherchons une agence pour piloter les comptes de notre groupe agroalimentaire. Avez-vous une plaquette tarifaire ?',
      created_at: new Date(Date.now() - 1000 * 60 * 120).toISOString(),
    },
  ],
  'conv-3': [
    {
      id: 'm-3-1',
      conversation_id: 'conv-3',
      direction: 'inbound',
      message_type: 'dm',
      content: 'Prix du polo noir taille L svp ? Vous livrez à Yopougon dès demain ?',
      created_at: new Date(Date.now() - 1000 * 60 * 240).toISOString(),
    },
  ],
  'conv-4': [
    {
      id: 'm-4-1',
      conversation_id: 'conv-4',
      direction: 'inbound',
      message_type: 'dm',
      content:
        "J'ai vu votre vidéo démo, la qualité a l'air top ! C'est disponible tout de suite ?",
      created_at: new Date(Date.now() - 1000 * 60 * 360).toISOString(),
    },
  ],
};

const PLATFORM_LABELS: Record<string, string> = {
  whatsapp: 'WhatsApp',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
};

export default function InboxPage() {
  const [conversations, setConversations] = useState<InboxConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, InboxMessage[]>>({});
  const [replyText, setReplyText] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Filters: Folder (Pane 1), Read tab (Pane 2), Channel
  const [folderFilter, setFolderFilter] = useState<'inbox' | 'unread' | 'hot' | '24h' | 'archived'>('inbox');
  const [channelFilter, setChannelFilter] = useState<string>('all');
  const [showAiSuggestions, setShowAiSuggestions] = useState(false);
  const [mobileShowThread, setMobileShowThread] = useState(false);

  // Payment, Cal.com v2 & Feedback
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState<number>(150000);
  const [paymentOperator, setPaymentOperator] = useState<string>('wave');
  const [paymentCurrency, setPaymentCurrency] = useState<string>('XOF');
  const [paymentGenerating, setPaymentGenerating] = useState(false);
  const [calModalOpen, setCalModalOpen] = useState(false);
  const [calSaving, setCalSaving] = useState(false);
  const [calApiKeyInput, setCalApiKeyInput] = useState('');
  const [calBookingUrlInput, setCalBookingUrlInput] = useState('');
  const [calConfig, setCalConfig] = useState<{
    configured: boolean;
    source?: string;
    username?: string | null;
    bookingUrl: string;
    eventTypes: Array<{
      id: number;
      title: string;
      slug: string;
      lengthInMinutes: number;
      bookingUrl: string;
    }>;
  }>({ configured: false, bookingUrl: '', eventTypes: [] });
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [connectedPlatforms, setConnectedPlatforms] = useState<string[]>([]);

  useEffect(() => {
    try {
      const savedConvs = localStorage.getItem('pulsesocial_inbox_conversations');
      const savedMsgs = localStorage.getItem('pulsesocial_inbox_messages');

      if (savedConvs) {
        const parsed = JSON.parse(savedConvs);
        setConversations(parsed);
        let preferredId: string | null = null;
        if (typeof window !== 'undefined') {
          const urlConv = new URLSearchParams(window.location.search).get('conv');
          const storedConv = sessionStorage.getItem('pulsesocial_inbox_active_conv');
          const candidate = urlConv || storedConv;
          if (candidate && parsed.some((c: InboxConversation) => c.id === candidate)) {
            preferredId = candidate;
          }
        }
        if (preferredId) {
          setActiveConvId(preferredId);
        } else if (parsed.length > 0) {
          setActiveConvId(parsed[0].id);
        }
      } else {
        setConversations(INITIAL_DEMO_CONVERSATIONS);
        setActiveConvId(INITIAL_DEMO_CONVERSATIONS[0].id);
        localStorage.setItem(
          'pulsesocial_inbox_conversations',
          JSON.stringify(INITIAL_DEMO_CONVERSATIONS)
        );
      }

      if (savedMsgs) {
        setMessages(JSON.parse(savedMsgs));
      } else {
        setMessages(INITIAL_DEMO_MESSAGES);
        localStorage.setItem(
          'pulsesocial_inbox_messages',
          JSON.stringify(INITIAL_DEMO_MESSAGES)
        );
      }
    } catch {
      setConversations(INITIAL_DEMO_CONVERSATIONS);
      setMessages(INITIAL_DEMO_MESSAGES);
      setActiveConvId(INITIAL_DEMO_CONVERSATIONS[0].id);
    }

    fetch('/api/social/connect', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.accounts)) {
          setConnectedPlatforms(
            Array.from(
              new Set(
                data.accounts
                  .filter(
                    (a: { is_connected?: boolean; status?: string }) =>
                      a.is_connected || a.status === 'active'
                  )
                  .map((a: { platform?: string }) => String(a.platform || '').toUpperCase())
                  .filter(Boolean)
              )
            )
          );
        }
      })
      .catch(() => { });

    fetch('/api/inbox/calcom', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.success) {
          setCalConfig({
            configured: Boolean(data.configured),
            source: data.source,
            username: data.username || null,
            bookingUrl: data.bookingUrl || '',
            eventTypes: Array.isArray(data.eventTypes) ? data.eventTypes : [],
          });
          if (data.bookingUrl) setCalBookingUrlInput(data.bookingUrl);
        }
      })
      .catch(() => {});
  }, []);

  const showToast = (msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ type, message: msg });
    setTimeout(() => setToast(null), 4000);
  };

  const persistConversations = (updated: InboxConversation[]) => {
    setConversations(updated);
    try {
      localStorage.setItem('pulsesocial_inbox_conversations', JSON.stringify(updated));
    } catch {
      // ignore
    }
  };

  const handleSelectConversation = (conv: InboxConversation) => {
    setActiveConvId(conv.id);
    setMobileShowThread(true);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('pulsesocial_inbox_active_conv', conv.id);
        const nextUrl = buildUrlWithParams(
          `${window.location.pathname}${window.location.search}${window.location.hash}`,
          { conv: conv.id }
        );
        window.history.replaceState({}, '', nextUrl);
      } catch {
        // ignore
      }
    }
    if ((conv.unread_count || 0) > 0) {
      persistConversations(
        conversations.map((c) => (c.id === conv.id ? { ...c, unread_count: 0 } : c))
      );
    }
  };

  const handleSendMessage = () => {
    if (!activeConv || !replyText.trim()) return;

    const newMsg: InboxMessage = {
      id: `msg-${Date.now()}`,
      conversation_id: activeConv.id,
      direction: 'outbound',
      message_type: 'dm',
      content: replyText.trim(),
      created_at: new Date().toISOString(),
    };

    const updatedMsgs = {
      ...messages,
      [activeConv.id]: [...activeMessages, newMsg],
    };

    setMessages(updatedMsgs);
    try {
      localStorage.setItem('pulsesocial_inbox_messages', JSON.stringify(updatedMsgs));
    } catch {
      // ignore
    }

    setReplyText('');
    showToast('✓ Message envoyé au prospect !');
  };

  const handleToggleArchive = (conv: InboxConversation) => {
    const nextStatus: InboxConversation['status'] = conv.status === 'closed' ? 'open' : 'closed';
    persistConversations(
      conversations.map((c) => (c.id === conv.id ? { ...c, status: nextStatus } : c))
    );
    showToast(nextStatus === 'closed' ? 'Conversation archivée.' : 'Conversation restaurée.');
  };

  const handleToggleUnread = (conv: InboxConversation) => {
    const nextUnread = (conv.unread_count || 0) > 0 ? 0 : 1;
    persistConversations(
      conversations.map((c) => (c.id === conv.id ? { ...c, unread_count: nextUnread } : c))
    );
  };

  const handleSimulateLead = () => {
    const randomNames = ['Mamadou Koné', 'Fatou Cissé', 'Christian Kouassi', 'Esther Gnagne'];
    const randomName = randomNames[Math.floor(Math.random() * randomNames.length)];
    const newId = `conv-${Date.now()}`;

    const newLead: InboxConversation = {
      id: newId,
      workspace_id: 'default',
      social_account_id: 'wa-auto',
      platform: 'whatsapp',
      customer_name: randomName,
      customer_username: '+225 07 ' + Math.floor(10000000 + Math.random() * 90000000),
      customer_avatar_url: '/logo.svg',
      status: 'open',
      sentiment: 'positive',
      tags: ['Prospect Chaud', 'WhatsApp'],
      last_message_preview:
        "Bonjour ! Je suis intéressé par votre offre. Pouvez-vous m'envoyer votre lien Wave ?",
      last_message_at: new Date().toISOString(),
      unread_count: 1,
      lead_score: 96,
      intent: 'hot_lead',
      deal_value: 120000,
      phone: '+2250700000000',
      window_expires_at: new Date(Date.now() + 1000 * 60 * 60 * 24).toISOString(),
    };

    const newMsg: InboxMessage = {
      id: `msg-sim-${Date.now()}`,
      conversation_id: newId,
      direction: 'inbound',
      message_type: 'dm',
      content:
        "Bonjour ! Je suis intéressé par votre offre. Pouvez-vous m'envoyer votre lien Wave ?",
      created_at: new Date().toISOString(),
    };

    const updatedConvs = [newLead, ...conversations];
    const updatedMsgs = { ...messages, [newId]: [newMsg] };

    persistConversations(updatedConvs);
    setMessages(updatedMsgs);
    setActiveConvId(newId);
    setMobileShowThread(true);
    try {
      localStorage.setItem('pulsesocial_inbox_messages', JSON.stringify(updatedMsgs));
    } catch {
      // ignore
    }
    showToast(`Nouveau prospect détecté : ${randomName}`);
  };

  // Dispatch to CRM (Real Supabase persistence via /api/crm/prospects)
  const handleSendToCRM = async () => {
    if (!activeConv) return;

    try {
      const res = await fetch('/api/crm/prospects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: activeConv.customer_name,
          platform: (activeConv.platform || 'whatsapp') as SocialPlatform,
          handle: activeConv.customer_username,
          avatar_url: activeConv.customer_avatar_url,
          deal_value: activeConv.deal_value || 75000,
          currency: 'FCFA',
          status: 'contacted',
          lead_score: activeConv.lead_score || 85,
          notes: `Issu de la Boîte de réception PulseSocial. Dernier message : "${activeConv.last_message_preview}"`,
          phone: activeConv.phone,
          inbox_conversation_id: activeConv.id,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if ((res.status === 200 || res.status === 201) && data.success) {
        window.dispatchEvent(new Event('crm-updated'));
        showToast(`✓ ${activeConv.customer_name} enregistré dans le CRM !`, 'success');
      } else {
        showToast(data.error || `Échec d'enregistrement CRM (${res.status})`, 'error');
      }
    } catch {
      showToast('Erreur réseau lors de l’envoi vers le CRM.', 'error');
    }
  };

  const handleInsertPaymentLink = async () => {
    if (!activeConv || paymentGenerating) return;
    setPaymentGenerating(true);
    try {
      const res = await fetch('/api/inbox/payment-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(paymentAmount) || 5000,
          currency: paymentCurrency,
          operator: paymentOperator,
          customerName: activeConv.customer_name,
          customerPhone: activeConv.phone || '',
          conversationId: activeConv.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.checkoutUrl) {
        showToast(data?.error || 'Impossible de générer le lien SasPay.', 'error');
        return;
      }

      const formattedAmount = (Number(paymentAmount) || 0).toLocaleString('fr-FR');
      const insertText = `Voici votre lien de paiement sécurisé SasPay (${paymentOperator.toUpperCase()} • ${formattedAmount} ${paymentCurrency}) :\n${data.checkoutUrl}`;
      setReplyText((prev) => (prev ? `${prev}\n\n${insertText}` : insertText));
      setPaymentModalOpen(false);
      showToast(`✓ Lien SasPay (${data.mode === 'sandbox' ? 'Sandbox' : 'Live'}) généré et inséré.`);
    } catch {
      showToast('Erreur réseau lors de la création du lien SasPay.', 'error');
    } finally {
      setPaymentGenerating(false);
    }
  };

  const insertCalUrlIntoComposer = (url: string, label?: string) => {
    const calText = `Réservez votre créneau${label ? ` (${label})` : ''} directement ici :\n${url}`;
    setReplyText((prev) => (prev ? `${prev}\n\n${calText}` : calText));
    setCalModalOpen(false);
    showToast('✓ Lien de rendez-vous Cal.com inséré.');
  };

  const handleInsertCalLink = () => {
    if (calConfig.configured && calConfig.eventTypes.length === 1) {
      const ev = calConfig.eventTypes[0];
      insertCalUrlIntoComposer(ev.bookingUrl, `${ev.lengthInMinutes} min`);
      return;
    }
    setCalModalOpen(true);
  };

  const handleSaveCalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!calApiKeyInput.trim() && !calBookingUrlInput.trim()) return;
    setCalSaving(true);
    try {
      const res = await fetch('/api/inbox/calcom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(calApiKeyInput.trim() ? { apiKey: calApiKeyInput.trim() } : {}),
          ...(calBookingUrlInput.trim() ? { bookingUrl: calBookingUrlInput.trim() } : {}),
          autoCreateDefaultEvent: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        showToast(data?.error || 'Configuration Cal.com refusée.', 'error');
        return;
      }
      setCalConfig({
        configured: Boolean(data.configured),
        username: data.username || null,
        bookingUrl: data.bookingUrl || '',
        eventTypes: Array.isArray(data.eventTypes) ? data.eventTypes : [],
      });
      setCalApiKeyInput('');
      showToast(`✓ ${data.message || 'Cal.com configuré !'}`);
      if (data.bookingUrl) {
        insertCalUrlIntoComposer(data.bookingUrl);
      }
    } catch {
      showToast('Erreur réseau lors de la configuration Cal.com.', 'error');
    } finally {
      setCalSaving(false);
    }
  };

  const handleCopyLinkedInScript = () => {
    const script =
      replyText.trim() ||
      `Bonjour ${activeConv?.customer_name},\n\nMerci pour votre intérêt. Voici notre grille tarifaire et nos disponibilités pour un échange rapide cette semaine.\n\nBien cordialement,`;
    navigator.clipboard.writeText(script);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 3000);
    showToast('✓ Message copié dans le presse-papier.');
  };

  const openCount = conversations.filter((c) => c.status !== 'closed').length;
  const unreadCount = conversations.filter(
    (c) => c.status !== 'closed' && (c.unread_count || 0) > 0
  ).length;
  const hotCount = conversations.filter(
    (c) => c.status !== 'closed' && (c.lead_score || 0) >= 75
  ).length;
  const window24hCount = conversations.filter(
    (c) => c.status !== 'closed' && Boolean(c.window_expires_at)
  ).length;
  const archivedCount = conversations.filter((c) => c.status === 'closed').length;

  const filteredConversations = conversations.filter((conv) => {
    if (folderFilter === 'archived') {
      if (conv.status !== 'closed') return false;
    } else {
      if (conv.status === 'closed') return false;
      if (folderFilter === 'unread' && (conv.unread_count || 0) <= 0) return false;
      if (folderFilter === 'hot' && (conv.lead_score || 0) < 75) return false;
      if (folderFilter === '24h' && !conv.window_expires_at) return false;
    }

    if (channelFilter !== 'all' && conv.platform !== channelFilter) return false;

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        conv.customer_name.toLowerCase().includes(q) ||
        conv.customer_username.toLowerCase().includes(q) ||
        conv.last_message_preview.toLowerCase().includes(q)
      );
    }

    return true;
  });

  const activeConv =
    filteredConversations.find((c) => c.id === activeConvId) ||
    (filteredConversations.length > 0 ? filteredConversations[0] : null);
  const activeMessages = activeConv ? messages[activeConv.id] || [] : [];

  return (
    <div className="max-w-7xl mx-auto flex flex-col gap-3 h-[calc(100dvh-7rem)] lg:h-[calc(100dvh-4.5rem)] min-h-[540px]">
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          className={`fixed top-4 right-4 z-50 px-4 py-3 rounded-2xl text-white font-bold text-xs shadow-xl flex items-center gap-2 ${toast.type === 'error' ? 'bg-rose-600' : 'bg-emerald-600'
            }`}
        >
          {toast.type === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.message}</span>
          {toast.type === 'success' && (
            <Link
              href="/crm"
              className="ml-2 underline text-[11px] bg-black/20 px-2 py-0.5 rounded"
            >
              CRM
            </Link>
          )}
        </div>
      )}

      {/* Mobile & Tablet compact bar (< lg) */}
      <div className="lg:hidden flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg font-black font-fredoka text-[#1E1B4B] flex items-center gap-2">
            <Inbox className="w-5 h-5 text-[#7C3AED]" />
            <span>Boîte de réception</span>
          </h1>
          <div className="flex items-center gap-2">
            {connectedPlatforms.length > 0 && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                {connectedPlatforms.length} actif(s)
              </span>
            )}
            {process.env.NODE_ENV === 'development' && (
              <button
                type="button"
                onClick={handleSimulateLead}
                className="px-2.5 py-1.5 rounded-xl bg-[#7C3AED] text-white text-[11px] font-bold"
              >
                + Lead
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {[
            { id: 'inbox', label: `Réception (${openCount})` },
            { id: 'unread', label: `Non lus (${unreadCount})` },
            { id: 'hot', label: `Chauds (${hotCount})` },
            { id: '24h', label: `24h (${window24hCount})` },
            { id: 'archived', label: `Archivés (${archivedCount})` },
          ].map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setFolderFilter(f.id as any);
                setMobileShowThread(false);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${folderFilter === f.id
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
                }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main 3-Pane Shell matching reference layout */}
      <div className="flex-1 min-h-0 bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden flex">
        {/* PANE 1: Left Navigation Folders & Channels (Desktop >= lg) */}
        <aside className="hidden lg:flex w-56 shrink-0 border-r border-slate-200 flex-col bg-slate-50/60">
          <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between">
            <span className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#7C3AED]" />
              <span>Pulse Inbox</span>
            </span>
            {process.env.NODE_ENV === 'development' && (
              <button
                type="button"
                onClick={handleSimulateLead}
                title="Simuler un prospect"
                className="p-1.5 rounded-lg bg-violet-100 text-[#7C3AED] hover:bg-violet-200 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-5">
            <div className="space-y-1">
              {[
                { id: 'inbox', label: 'Boîte de réception', count: openCount, icon: Inbox },
                { id: 'unread', label: 'Non lus', count: unreadCount, icon: MailOpen },
                { id: 'hot', label: 'Prospects Chauds', count: hotCount, icon: Flame },
                { id: '24h', label: 'Fenêtre 24h', count: window24hCount, icon: Clock },
                { id: 'archived', label: 'Archivés', count: archivedCount, icon: Archive },
              ].map((item) => {
                const Icon = item.icon;
                const active = folderFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFolderFilter(item.id as any)}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${active
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'text-slate-700 hover:bg-slate-200/60'
                      }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    <span
                      className={`text-[11px] font-bold ${active ? 'text-slate-200' : 'text-slate-500'
                        }`}
                    >
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-1">
              <p className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Canaux
              </p>
              {[
                { id: 'all', label: 'Tous les canaux' },
                { id: 'whatsapp', label: 'WhatsApp' },
                { id: 'instagram', label: 'Instagram' },
                { id: 'linkedin', label: 'LinkedIn' },
                { id: 'facebook', label: 'Facebook' },
                { id: 'tiktok', label: 'TikTok' },
              ].map((ch) => {
                const count =
                  ch.id === 'all'
                    ? conversations.length
                    : conversations.filter((c) => c.platform === ch.id).length;
                const active = channelFilter === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => setChannelFilter(ch.id)}
                    className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${active
                      ? 'bg-violet-100 text-[#7C3AED] font-bold'
                      : 'text-slate-600 hover:bg-slate-200/50'
                      }`}
                  >
                    <span>{ch.label}</span>
                    <span className="text-[11px] text-slate-500">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-3 border-t border-slate-200 text-[11px]">
            {connectedPlatforms.length > 0 ? (
              <div className="flex items-center gap-1.5 text-emerald-700 font-semibold">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                <span className="truncate">{connectedPlatforms.join(', ')}</span>
              </div>
            ) : (
              <Link
                href="/settings?tab=oauth"
                className="flex items-center gap-1.5 text-[#7C3AED] font-semibold hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Connecter un réseau</span>
              </Link>
            )}
          </div>
        </aside>

        {/* PANE 2: Conversations List */}
        <section
          className={`${mobileShowThread ? 'hidden md:flex' : 'flex'
            } w-full md:w-80 xl:w-96 shrink-0 border-r border-slate-200 flex-col min-h-0 bg-white`}
        >
          {/* List Header + Tous / Non lus toggle */}
          <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
            <h2 className="font-bold text-base text-slate-900">Messages</h2>
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setFolderFilter(folderFilter === 'unread' ? 'inbox' : folderFilter)}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${folderFilter !== 'unread' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
              >
                Tous
              </button>
              <button
                type="button"
                onClick={() => setFolderFilter('unread')}
                className={`px-2.5 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${folderFilter === 'unread' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-500'
                  }`}
              >
                Non lus
              </button>
            </div>
          </div>

          {/* Search & compact channel select on tablet */}
          <div className="p-3 border-b border-slate-100 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher..."
                className="w-full pl-8 pr-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 placeholder-slate-400 focus:outline-none focus:border-[#7C3AED] focus:bg-white"
              />
            </div>

            <div className="lg:hidden flex items-center gap-1.5 overflow-x-auto">
              {['all', 'whatsapp', 'instagram', 'linkedin', 'facebook', 'tiktok'].map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold whitespace-nowrap cursor-pointer ${channelFilter === ch
                    ? 'bg-violet-100 text-[#7C3AED]'
                    : 'bg-slate-100 text-slate-600'
                    }`}
                >
                  {ch === 'all' ? 'Tous' : PLATFORM_LABELS[ch] || ch}
                </button>
              ))}
            </div>
          </div>

          {/* Scrollable Conversations Cards */}
          <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-2">
            {filteredConversations.length === 0 ? (
              <div className="py-12 px-4 text-center text-xs text-slate-400 space-y-2">
                <Inbox className="w-8 h-8 text-slate-300 mx-auto" />
                <p>Aucune conversation trouvée.</p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected = activeConv && conv.id === activeConv.id;
                const score = conv.lead_score || 50;

                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv)}
                    className={`w-full text-left p-3.5 rounded-xl border transition-all cursor-pointer space-y-1.5 ${isSelected
                      ? 'bg-slate-100/90 border-slate-300 shadow-2xs'
                      : 'bg-white border-slate-200/80 hover:bg-slate-50'
                      }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-xs text-slate-900 truncate">
                          {conv.customer_name}
                        </span>
                        {(conv.unread_count || 0) > 0 && (
                          <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />
                        )}
                      </div>
                      <FormattedDate
                        date={conv.last_message_at}
                        formatType="time"
                        className="text-[11px] text-slate-400 shrink-0"
                      />
                    </div>

                    <p className="text-[11px] font-semibold text-slate-700 truncate">
                      {PLATFORM_LABELS[conv.platform || 'whatsapp'] || conv.platform} • {conv.customer_username}
                    </p>

                    <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug">
                      {conv.last_message_preview}
                    </p>

                    <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${score >= 80
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700'
                          }`}
                      >
                        {score}%
                      </span>
                      {conv.deal_value && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-violet-50 text-[#7C3AED]">
                          {conv.deal_value.toLocaleString()} F
                        </span>
                      )}
                      {conv.window_expires_at && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700">
                          24h
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* PANE 3: Active Thread & Reply */}
        <section
          className={`${mobileShowThread ? 'flex' : 'hidden md:flex'
            } flex-1 flex-col min-w-0 min-h-0 bg-white`}
        >
          {activeConv ? (
            <>
              {/* Toolbar */}
              <div className="min-h-14 px-3 sm:px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setMobileShowThread(false)}
                    className="md:hidden p-2 rounded-lg hover:bg-slate-100 text-slate-700 cursor-pointer"
                    aria-label="Retour à la liste"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleArchive(activeConv)}
                    className="p-2 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                    title={activeConv.status === 'closed' ? 'Restaurer' : 'Archiver'}
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleUnread(activeConv)}
                    className="p-2 rounded-lg hover:bg-slate-100 text-slate-600 cursor-pointer"
                    title="Marquer comme non lu"
                  >
                    <MailOpen className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setShowAiSuggestions((prev) => !prev)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${showAiSuggestions
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                  >
                    <Wand2 className="w-3.5 h-3.5 text-amber-500" />
                    <span>Réponses IA</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentAmount(activeConv?.deal_value || 150000);
                      setPaymentModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[11px] font-bold cursor-pointer"
                  >
                    <CreditCard className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Paiement</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleInsertCalLink}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold cursor-pointer"
                  >
                    <Calendar className="w-3.5 h-3.5 text-violet-600" />
                    <span className="hidden sm:inline">RDV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleSendToCRM}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-[11px] font-bold shadow-2xs cursor-pointer"
                  >
                    <Briefcase className="w-3.5 h-3.5" />
                    <span>Envoyer au CRM</span>
                  </button>
                </div>
              </div>

              {/* Contact Info Header */}
              <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={activeConv.customer_avatar_url}
                    name={activeConv.customer_name}
                    size={40}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-sm text-slate-900 truncate">
                        {activeConv.customer_name}
                      </h3>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                        {PLATFORM_LABELS[activeConv.platform || 'whatsapp'] || activeConv.platform}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {activeConv.customer_username} • Score {activeConv.lead_score || 85}%
                    </p>
                  </div>
                </div>

                {activeConv.platform === 'linkedin' ? (
                  <button
                    type="button"
                    onClick={handleCopyLinkedInScript}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    {copiedScript ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedScript ? 'Copié' : 'Copier script'}</span>
                  </button>
                ) : (
                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full border border-emerald-200 shrink-0">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Fenêtre 24h</span>
                  </span>
                )}
              </div>

              {/* Scrollable Messages Thread */}
              <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/40">
                {activeMessages.map((msg) => {
                  const isOutbound = msg.direction === 'outbound';
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isOutbound ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] sm:max-w-[75%] px-4 py-3 rounded-2xl text-xs leading-relaxed shadow-2xs ${isOutbound
                          ? 'bg-slate-900 text-white rounded-br-sm'
                          : 'bg-white text-slate-800 border border-slate-200 rounded-bl-sm'
                          }`}
                      >
                        <p className="whitespace-pre-line">{msg.content}</p>
                      </div>
                      <FormattedDate
                        date={msg.created_at}
                        formatType="time"
                        className="text-[10px] text-slate-400 mt-1 px-1"
                      />
                    </div>
                  );
                })}
              </div>

              {/* Optional Collapsible AI Suggestions */}
              {showAiSuggestions && (
                <div className="px-4 py-2.5 border-t border-slate-200 bg-amber-50/40 grid grid-cols-1 sm:grid-cols-3 gap-2 shrink-0">
                  {[
                    {
                      title: 'Proposition & Tarif',
                      text: `Bonjour ${activeConv.customer_name} ! Notre offre s'élève à ${(
                        activeConv.deal_value || 75000
                      ).toLocaleString()} FCFA. Souhaitez-vous le lien de paiement ?`,
                    },
                    {
                      title: 'Rassurance',
                      text: `Bonjour ${activeConv.customer_name}, nous garantissons un accompagnement réactif 7j/7. Voulez-vous fixer un court échange ?`,
                    },
                    {
                      title: 'Clôture rapide',
                      text: `Parfait ! Vous pouvez valider dès maintenant via Wave ou Orange Money pour un démarrage immédiat.`,
                    },
                  ].map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setReplyText(item.text);
                        setShowAiSuggestions(false);
                      }}
                      className="p-2 rounded-xl bg-white border border-slate-200 hover:border-[#7C3AED] text-left cursor-pointer"
                    >
                      <span className="font-bold text-[10px] text-[#7C3AED] block">{item.title}</span>
                      <span className="text-[10px] text-slate-600 line-clamp-2">{item.text}</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Bottom Reply Box */}
              <div className="p-3 sm:p-4 border-t border-slate-200 bg-white shrink-0">
                <div className="rounded-xl border border-slate-200 bg-white p-2.5 focus-within:border-[#7C3AED] transition-colors">
                  <textarea
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    rows={2}
                    placeholder={`Répondre à ${activeConv.customer_name}...`}
                    className="w-full text-xs text-slate-900 placeholder-slate-400 resize-none focus:outline-none bg-transparent"
                  />
                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 mt-1">
                    {activeConv.platform === 'linkedin' ? (
                      <button
                        type="button"
                        onClick={handleCopyLinkedInScript}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copier pour LinkedIn</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSendMessage}
                        disabled={!replyText.trim()}
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Envoyer</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-400">
              <Inbox className="w-10 h-10 text-slate-300 mb-2" />
              <p className="text-sm font-semibold text-slate-600">Aucune conversation sélectionnée</p>
            </div>
          )}
        </section>
      </div>

      {/* Payment Link Generator Modal (Light mode) */}
      {paymentModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-emerald-600" />
                <span>Générer un lien de paiement</span>
              </h3>
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-700 font-bold block mb-1.5">Opérateur</label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'wave', label: 'Wave' },
                    { id: 'orange_money', label: 'Orange Money' },
                    { id: 'mtn_momo', label: 'MTN MoMo' },
                    { id: 'moov', label: 'Moov Money' },
                    { id: 'card', label: 'Carte (SasPay)' },
                  ].map((op) => (
                    <button
                      key={op.id}
                      type="button"
                      onClick={() => setPaymentOperator(op.id)}
                      className={`p-2 rounded-xl font-bold text-[11px] border cursor-pointer ${paymentOperator === op.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                    >
                      {op.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-slate-700 font-bold block mb-1">Montant</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(Number(e.target.value))}
                    className="flex-1 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-bold text-sm focus:outline-none focus:border-[#7C3AED]"
                  />
                  <select
                    value={paymentCurrency}
                    onChange={(e) => setPaymentCurrency(e.target.value)}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-bold text-xs"
                  >
                    <option value="XOF">FCFA</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="USD">USD ($)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPaymentModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleInsertPaymentLink}
                disabled={paymentGenerating}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {paymentGenerating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{paymentGenerating ? 'Génération SasPay...' : 'Générer le lien SasPay'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cal.com v2 Event Picker / Quick Setup Modal */}
      {calModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Calendar className="w-4 h-4 text-violet-600" />
                <span>Prendre un Rendez-vous (Cal.com v2)</span>
              </h3>
              <button
                type="button"
                onClick={() => setCalModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            {calConfig.configured && calConfig.eventTypes.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold text-slate-600">
                  Choisir un type d&apos;événement {calConfig.username ? `(@${calConfig.username})` : ''} :
                </p>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {calConfig.eventTypes.map((ev) => (
                    <button
                      key={`${ev.id}-${ev.slug}`}
                      type="button"
                      onClick={() => insertCalUrlIntoComposer(ev.bookingUrl, `${ev.lengthInMinutes} min`)}
                      className="w-full flex items-center justify-between p-3 rounded-xl bg-slate-50 hover:bg-violet-50 border border-slate-200 hover:border-violet-300 text-left cursor-pointer"
                    >
                      <div>
                        <p className="text-xs font-bold text-slate-900">{ev.title}</p>
                        <p className="text-[10px] text-slate-500 truncate">{ev.bookingUrl}</p>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-700 shrink-0">
                        {ev.lengthInMinutes} min
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleSaveCalConfig} className="space-y-3 pt-2 border-t border-slate-100 text-xs">
              <p className="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                <KeyRound className="w-3.5 h-3.5 text-violet-600" />
                <span>
                  {calConfig.configured
                    ? 'Mettre à jour votre connexion Cal.com API v2 :'
                    : 'Connecter Cal.com une seule fois (ou définir CAL_API_KEY) :'}
                </span>
              </p>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Clé API Cal.com v2 (Settings → Developer → API keys)
                </label>
                <input
                  type="password"
                  placeholder="cal_live_..."
                  value={calApiKeyInput}
                  onChange={(e) => setCalApiKeyInput(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-mono text-xs focus:outline-none focus:border-violet-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Ou lien direct Cal.com (optionnel si clé API fournie)
                </label>
                <input
                  type="url"
                  placeholder="https://cal.com/votre-nom/15min"
                  value={calBookingUrlInput}
                  onChange={(e) => setCalBookingUrlInput(e.target.value)}
                  className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-mono text-xs focus:outline-none focus:border-violet-500"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCalModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Fermer
                </button>
                <button
                  type="submit"
                  disabled={calSaving || (!calApiKeyInput.trim() && !calBookingUrlInput.trim())}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {calSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Enregistrer &amp; Synchroniser</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
