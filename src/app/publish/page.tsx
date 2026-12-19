'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect } from 'react';
import { CalendarView } from '@/components/CalendarView';
import { ComposerModal } from '@/components/ComposerModal';
import { Post, SocialAccount, SocialPlatform } from '@/lib/types';
import { FormattedDate } from '@/components/FormattedDate';
import { getRoleCapabilities, normalizeRole, UserRole } from '@/lib/permissions';
import { buildUrlWithParams, useUrlSyncedTab } from '@/lib/usePersistentState';
import { buildCleanPostUpdatePayload } from '@/lib/post-validation';
import {
  Calendar,
  List,
  Filter,
  Plus,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileEdit,
  Trash2,
  Eye,
  Check,
  Sparkles,
  Wand2,
  Building2,
  Target,
  X,
  Loader2,
  Send,
  Film,
  AlertTriangle,
} from 'lucide-react';

interface SectorTemplate {
  title: string;
  hook: string;
  content: string;
  cta: string;
  platforms: SocialPlatform[];
}

const SECTOR_DATA: Record<string, SectorTemplate[]> = {
  ecommerce: [
    {
      title: 'Focus Produit Vedette',
      hook: '🔥 Ce détail fait toute la différence dans votre quotidien...',
      content: 'Découvrez notre nouvelle collection conçue avec soin pour sublimer votre style sans compromis sur le confort.\n\n✨ Matières nobles certifiées\n⚡ Finitions haute précision\n🚚 Livraison express 24h & Paiement Mobile Money sécurisé.',
      cta: '👉 Cliquez sur le lien en bio ou envoyez "PRODUIT" en DM pour recevoir votre code promo -15% !',
      platforms: ['instagram', 'facebook', 'tiktok'],
    },
    {
      title: 'Preuve Sociale & Avis Client',
      hook: '⭐ "J\'ai commandé lundi, reçu mardi à Abidjan !" - Marc K.',
      content: 'Rien ne nous fait plus plaisir que vos retours d\'expérience. Merci à nos plus de 1 200 clients qui nous font confiance chaque mois.\n\nNos stocks partent très vite sur les séries les plus demandées.',
      cta: '📲 Commandez directement via WhatsApp en cliquant sur notre Pulse Page !',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Offre Limitée / Urgence',
      hook: '⏳ Dernières 48 heures pour profiter de notre pack exclusif.',
      content: 'Ne passez pas à côté : le pack duo comprend votre article favori + un accessoire offert.\n\nOffre valable jusqu\'à épuisement strict des stocks.',
      cta: '🛒 Réservez votre commande en 1 clic via le lien dans notre bio.',
      platforms: ['facebook', 'instagram', 'tiktok'],
    },
    {
      title: 'Coulisses & Création',
      hook: '👀 Comment nous sélectionnons nos arrivages chaque semaine...',
      content: 'Chaque pièce passe par 3 étapes de contrôle qualité rigoureux avant d\'arriver entre vos mains.\n\nLa satisfaction client est notre priorité absolue.',
      cta: '💬 Quelle couleur préférez-vous ? Dites-le nous en commentaire !',
      platforms: ['tiktok', 'instagram'],
    },
    {
      title: 'Astuce d\'Entretien',
      hook: '💡 3 erreurs courantes qui abîment vos articles (et comment les éviter)',
      content: '1. Ne jamais laver à température trop élevée\n2. Éviter le séchage direct au soleil intense\n3. Utiliser un savon doux adapté\n\nGardez vos pièces comme neuves pendant des années.',
      cta: '🔖 Enregistrez ce post pour ne pas l\'oublier !',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Unboxing & Vidéo Démo',
      hook: '📦 Déballage en direct de notre bestseller !',
      content: 'Regardez la texture et la robustesse en conditions réelles. Un design pensé pour durer.',
      cta: '👉 Lien d\'achat direct disponible sur notre profil.',
      platforms: ['tiktok', 'instagram'],
    },
    {
      title: 'FAQ Express',
      hook: '❓ "Est-ce que vous livrez à l\'intérieur du pays ?"',
      content: 'Oui ! Nous expédions partout sous 24 à 48h via nos partenaires logistiques agréés. Paiement à la livraison ou par Wave / Orange Money disponible.',
      cta: '📲 Écrivez-nous en message privé pour toute question !',
      platforms: ['facebook', 'instagram'],
    },
  ],
  restaurant: [
    {
      title: 'Plat Signature du Jour',
      hook: '🍽️ Le goût authentique qui réveille vos papilles à midi !',
      content: 'Préparé chaque matin avec des ingrédients frais du terroir par notre chef passionné.\n\nUn équilibre parfait de saveurs et d\'épices raffinées.',
      cta: '📍 Réservez votre table ou commandez à emporter via le lien WhatsApp en bio.',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Menu Déjeuner Express',
      hook: '⏱️ Pause déjeuner pressée mais envie de bien manger ?',
      content: 'Notre formule midi express est servie en moins de 15 minutes chrono :\nEntrée + Plat du jour + Boisson fraîche maison.',
      cta: '👉 Commandez dès 11h sur WhatsApp pour être livré à votre bureau à midi pile !',
      platforms: ['facebook', 'instagram'],
    },
    {
      title: 'Ambiance Soirée & Cocktail',
      hook: '🍹 Vendredi soir : décompressez autour de nos cocktails créations.',
      content: 'Ambiance feutrée, musique acoustique et planches gourmandes à partager entre collègues ou amis.',
      cta: '📞 Réservation fortement conseillée au +225 07 00 00 00 00.',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Les Coulisses du Chef',
      hook: '👨‍🍳 Le secret de notre marinade qui mijote depuis 6h du matin...',
      content: 'Aucun compromis sur la qualité : nous travaillons exclusivement avec des producteurs locaux sélectionnés.',
      cta: '❤️ Laissez un cœur si vous avez déjà l\'eau à la bouche !',
      platforms: ['tiktok', 'instagram'],
    },
    {
      title: 'Offre Spéciale Weekend',
      hook: '🎉 Ce dimanche : Brunch gourmand à volonté !',
      content: 'Buffet salé, viennoiseries chaudes, grillades et desserts artisanaux de 11h à 16h.',
      cta: '🎟️ Places limitées, réservez votre table en DM.',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Le Choix des Gourmets',
      hook: '🔥 Team Grillades ou Team Sauce Traditionnelle ?',
      content: 'Chaque semaine nos habitués débattent ! Les deux sont préparés avec nos sauces secrètes.',
      cta: '💬 Votez en commentaire et tentez de gagner votre plat offert ce vendredi !',
      platforms: ['facebook', 'tiktok'],
    },
    {
      title: 'Service Traiteur & Événements',
      hook: '🎂 Un anniversaire ou un séminaire d\'entreprise à organiser ?',
      content: 'Notre équipe traiteur s\'occupe de tout : cocktail dînatoire, buffet chaud et service impeccable.',
      cta: '📧 Demandez un devis personnalisé en 2h via notre lien en bio.',
      platforms: ['facebook', 'linkedin'],
    },
  ],
  b2b: [
    {
      title: 'Étude de Cas & ROI',
      hook: '📈 Comment notre client a généré +42% de leads qualifiés en 30 jours.',
      content: 'Voici la méthode exacte que nous avons déployée :\n1. Simplification de l\'entonnoir de conversion\n2. Optimisation des temps de réponse (< 15 min)\n3. Relance multi-canal automatisée.',
      cta: '📩 Commentez "AUDIT" pour recevoir notre grille d\'évaluation gratuite.',
      platforms: ['linkedin', 'twitter'],
    },
    {
      title: 'Erreur B2B Fréquente',
      hook: '⚠️ 90% des entreprises perdent des prospects faute de suivi dans les 24h.',
      content: 'Dans le B2B moderne, la réactivité est le premier facteur de conversion. Plus vous attendez, plus votre prospect se tourne vers un concurrent.',
      cta: '👉 Réservez un appel stratégique de 15 min via le lien sur mon profil.',
      platforms: ['linkedin', 'twitter'],
    },
    {
      title: 'Framework & Méthode',
      hook: '🧠 Le framework en 3 étapes pour structurer votre prospection commerciale :',
      content: '1. Identifier l\'intention d\'achat réelle\n2. Qualifier le budget et l\'urgence\n3. Clôturer avec un lien de paiement ou un devis clair sans friction.',
      cta: '💾 Enregistrez ce post et partagez-le à votre équipe commerciale !',
      platforms: ['linkedin'],
    },
    {
      title: 'Tendance Marché',
      hook: '🚀 L\'automatisation intelligente ne remplace pas l\'humain : elle décuple sa force.',
      content: 'Les meilleurs directeurs commerciaux utilisent les outils IA pour éliminer la saisie manuelle et se concentrer sur la négociation à haute valeur.',
      cta: '💬 Quel est votre plus grand défi commercial ce trimestre ?',
      platforms: ['linkedin', 'twitter'],
    },
    {
      title: 'Coulisses & Expertise',
      hook: '🔍 Ce que nous avons appris après avoir analysé plus de 50 000 conversations de vente...',
      content: 'La personnalisation du premier message triple le taux de réponse par rapport à un template générique.',
      cta: '👉 Suivez notre page pour recevoir nos analyses hebdomadaires.',
      platforms: ['linkedin'],
    },
    {
      title: 'Témoignage Dirigeant',
      hook: '💼 "Nous avons gagné 10h de travail par semaine dès le premier mois."',
      content: 'Retrouvez le témoignage complet de la directrice générale de Nexus Solutions sur l\'adoption de nos outils.',
      cta: '🔗 Lien de l\'interview complète disponible dans le premier commentaire.',
      platforms: ['linkedin'],
    },
    {
      title: 'Offre Accompagnement',
      hook: '🎯 Prêt à accélérer vos ventes ce mois-ci ?',
      content: 'Nous ouvrons 3 nouveaux créneaux d\'accompagnement sur-mesure pour les entreprises en croissance.',
      cta: '📩 Envoyez-moi un message privé pour échanger sur vos objectifs.',
      platforms: ['linkedin', 'twitter'],
    },
  ],
  realestate: [
    {
      title: 'Bien d\'Exception à la Vente',
      hook: '🏡 Villa contemporaine 5 pièces avec piscine à Cocody Danga.',
      content: 'Espaces lumineux, finitions haut de gamme, suite parentale avec dressing, cuisine équipée et groupe électrogène.\n\nQuartier calme, sécurisé 24/7.',
      cta: '📲 Contactez notre agent au +225 07 00 00 00 00 ou cliquez sur le lien en bio pour la visite virtuelle.',
      platforms: ['facebook', 'instagram'],
    },
    {
      title: 'Conseil Investisseur',
      hook: '💰 Où investir en 2026 pour obtenir un rendement locatif supérieur à 9% ?',
      content: 'Analyse des zones à fort potentiel de valorisation : infrastructures en développement, proximité des axes majeurs et demande locative soutenue.',
      cta: '📩 Envoyez "INVESTIR" en DM pour recevoir notre guide d\'investissement gratuit.',
      platforms: ['linkedin', 'facebook'],
    },
    {
      title: 'Appartement Clé en Main',
      hook: '🔑 Superbe 3 pièces meublé disponible immédiatement.',
      content: 'Idéal pour cadre d\'entreprise ou investissement Airbnb. Rentabilité démontrée.',
      cta: '👉 Visites sur rendez-vous uniquement : écrivez-nous en privé.',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Visite Vidéo / Drone',
      hook: '🎥 Vue aérienne : découvrez ce domaine d\'exception sous tous les angles.',
      content: 'Un cadre de vie verdoyant à 10 minutes du centre d\'affaires.',
      cta: '💬 Donnez votre avis sur cette vue en commentaire !',
      platforms: ['tiktok', 'instagram'],
    },
    {
      title: 'Guide Juridique & Foncier',
      hook: '📜 ACD, Titre foncier : comment sécuriser votre achat sans mauvaise surprise ?',
      content: 'Les 4 vérifications incontournables avant de verser le moindre acompte.',
      cta: '🔖 Enregistrez ce post pour vos futurs projets immobiliers.',
      platforms: ['facebook', 'linkedin'],
    },
    {
      title: 'Opportunité Terrain',
      hook: '📍 Terrain viabilisé de 600 m² avec arrêté d\'approbation.',
      content: 'Emplacement stratégique en pleine zone résidentielle en plein essor.',
      cta: '📞 Contact rapide via WhatsApp au lien en description.',
      platforms: ['facebook'],
    },
    {
      title: 'Nouveau Partenariat',
      hook: '🤝 Obtenez votre prêt immobilier plus rapidement grâce à nos banques partenaires.',
      content: 'Nous vous accompagnons dans le montage complet de votre dossier financier.',
      cta: '📩 Prenez rendez-vous avec notre courtier partenaire en DM.',
      platforms: ['linkedin', 'facebook'],
    },
  ],
  beauty: [
    {
      title: 'Résultat Avant / Après',
      hook: '✨ Transformation éclat : regardez ce résultat après seulement 3 semaines !',
      content: 'Notre sérum naturel enrichi au beurre de karité bio et acide hyaluronique redonne lumière et fermeté à votre peau sans agresser.',
      cta: '👉 Commandez le vôtre avec livraison à domicile via le lien en bio !',
      platforms: ['instagram', 'tiktok', 'facebook'],
    },
    {
      title: 'Routine Matin 3 Étapes',
      hook: '🌸 5 minutes chrono pour une peau lumineuse toute la journée :',
      content: '1. Nettoyage doux à l\'eau tiède\n2. Brume hydratante florale\n3. Protection solaire invisible indispensable.',
      cta: '💬 Quelle est votre étape préférée ? Partagez en commentaire !',
      platforms: ['tiktok', 'instagram'],
    },
    {
      title: 'Avis Clientes & Story',
      hook: '💖 "Mes tâches ont visiblement diminué !" - Témoignage d\'Aïcha',
      content: 'La formule a été testée et approuvée sous contrôle dermatologique.',
      cta: '📲 Envoyez "BEAUTE" en DM pour bénéficier d\'un diagnostic personnalisé gratuit.',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Pack Promo Weekend',
      hook: '🎁 Le coffret soin complet à prix tout doux ce weekend seulement.',
      content: 'Comprend : gommage exfoliant + masque réparateur + serviette microfibre offerte.',
      cta: '🛒 Lien direct de commande sécurisée par Mobile Money sur notre profil !',
      platforms: ['facebook', 'instagram'],
    },
    {
      title: 'Mythe vs Réalité Soin',
      hook: '❌ "Les peaux grasses n\'ont pas besoin d\'hydratation." VRAI ou FAUX ?',
      content: 'FAUX ! Une peau mal hydratée surproduit du sébum pour se protéger. Choisissez toujours une texture gel légère non comédogène.',
      cta: '🔖 Partagez cette astuce à une amie qui en a besoin !',
      platforms: ['instagram', 'tiktok'],
    },
    {
      title: 'Ingrédients Clés',
      hook: '🌿 Pourquoi nous avons banni les sulfates et les parabènes de tous nos soins.',
      content: 'Respect de la peau, respect de l\'environnement, formulations éco-certifiées.',
      cta: '👉 Retrouvez la composition détaillée sur notre boutique en ligne.',
      platforms: ['instagram', 'facebook'],
    },
    {
      title: 'Tutoriel Coiffure / Maquillage',
      hook: '💄 Réussir un teint parfait sans effet plâtre : le tuto rapide.',
      content: 'Moins de matière, plus d\'estompage : découvrez la gestuelle des professionnels.',
      cta: '❤️ Double-cliquez si le rendu vous plaît !',
      platforms: ['tiktok', 'instagram'],
    },
  ],
  coaching: [
    {
      title: 'Leçon d\'Impact & Mindset',
      hook: '💡 La compétence n°1 qui sépare ceux qui stagnent de ceux qui réussissent.',
      content: 'Ce n\'est pas le talent brut, c\'est la constance dans l\'exécution quotidienne.\n\nCeux qui gagnent ne sont pas plus intelligents : ils ont un système structuré.',
      cta: '👉 Partagez cette citation en story si elle vous inspire aujourd\'hui !',
      platforms: ['linkedin', 'instagram'],
    },
    {
      title: 'Étude de Cas Apprenant',
      hook: '🚀 D\'employé hésitant à entrepreneur rentable en 90 jours : le parcours de Sonia.',
      content: 'Sans réseau au départ, elle a appliqué le module prospection pas à pas pour signer ses 3 premiers clients corporate.',
      cta: '📩 Commentez "FORMATION" pour recevoir le programme complet en avant-première.',
      platforms: ['linkedin', 'facebook'],
    },
    {
      title: 'Webinar Gratuit / Masterclass',
      hook: '🎙️ Masterclass en direct ce jeudi à 19h00 GMT :',
      content: '"Comment doubler ses revenus de prestation de services sans sacrifier son temps personnel."\n\nSession de questions/réponses en direct.',
      cta: '🎟️ Inscription gratuite obligatoire via le lien dans la bio (places limitées).',
      platforms: ['linkedin', 'facebook', 'twitter'],
    },
    {
      title: 'Faux Débat / Prise de Position',
      hook: '🛑 Arrêtez de passer 4 heures par jour sur les réseaux sans stratégie claire.',
      content: '30 minutes ciblées avec un plan d\'action rapportent 10 fois plus qu\'une présence passive et désorganisée.',
      cta: '💬 Combien de temps consacrez-vous à votre prospection par semaine ?',
      platforms: ['linkedin', 'twitter'],
    },
    {
      title: 'Ressource Téléchargeable',
      hook: '🎁 Cadeau de la semaine : téléchargez notre Template de Planification Mensuelle.',
      content: 'Le même document que nous utilisons en interne pour piloter nos lancements.',
      cta: '📲 Lien de téléchargement instantané en bio.',
      platforms: ['linkedin', 'instagram'],
    },
    {
      title: 'Conseil Carrière',
      hook: '💼 3 questions à se poser avant de négocier son prochain contrat.',
      content: '1. Quelle valeur quantifiable ai-je apportée ?\n2. Quel est le coût pour me remplacer ?\n3. Quelle nouvelle responsabilité suis-je prêt à assumer ?',
      cta: '🔖 Enregistrez ce post pour votre prochain entretien !',
      platforms: ['linkedin'],
    },
    {
      title: 'Session Diagnostic Offerte',
      hook: '🎯 Bloqué dans votre développement professionnel ?',
      content: 'J\'offre cette semaine 5 créneaux d\'audit stratégique de 20 minutes pour faire le point sur vos blocages.',
      cta: '📩 Envoyez-moi "DIAGNOSTIC" par message privé pour réserver votre créneau.',
      platforms: ['linkedin', 'instagram'],
    },
  ],
};

const VIEW_MODE_OPTIONS = ['calendar', 'list'] as const;
const PLATFORM_FILTER_OPTIONS = ['all', 'instagram', 'linkedin', 'twitter', 'tiktok', 'facebook', 'pinterest', 'youtube', 'threads', 'whatsapp'] as const;
const STATUS_FILTER_OPTIONS = ['all', 'scheduled', 'approved', 'published', 'draft', 'failed'] as const;

export default function PublishPage() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [viewMode, setViewMode] = useUrlSyncedTab<'calendar' | 'list'>({
    paramName: 'view',
    allowed: VIEW_MODE_OPTIONS,
    defaultValue: 'calendar',
    storageKey: 'pulsesocial_publish_view',
  });
  const [platformFilter, setPlatformFilter] = useUrlSyncedTab<string>({
    paramName: 'platform',
    allowed: PLATFORM_FILTER_OPTIONS,
    defaultValue: 'all',
    storageKey: 'pulsesocial_publish_platform',
  });
  const [statusFilter, setStatusFilter] = useUrlSyncedTab<string>({
    paramName: 'status',
    allowed: STATUS_FILTER_OPTIONS,
    defaultValue: 'all',
    storageKey: 'pulsesocial_publish_status',
  });
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<Post | null>(null);
  const [selectedPost, setSelectedPost] = useState<Post | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [publishingPostId, setPublishingPostId] = useState<string | null>(null);
  const [isDispatchingDue, setIsDispatchingDue] = useState(false);
  const [userRole, setUserRole] = useState<UserRole>('client');
  const capabilities = getRoleCapabilities(userRole);

  // Calendar AI Generator Modal State
  const [calendarGeneratorOpen, setCalendarGeneratorOpen] = useState(false);
  const [selectedSector, setSelectedSector] = useState<string>('ecommerce');
  const [selectedObjective, setSelectedObjective] = useState<string>('sales');
  const [selectedFrequency, setSelectedFrequency] = useState<number>(3);
  const [isGeneratingCalendar, setIsGeneratingCalendar] = useState(false);

  const fetchPostsAndAccounts = async () => {
    try {
      const [postsRes, accsRes] = await Promise.all([
        fetch('/api/posts', { cache: 'no-store' }),
        fetch('/api/social/connect', { cache: 'no-store' }),
      ]);

      if (postsRes.ok) {
        const data = await postsRes.json();
        if (data.posts) setPosts(data.posts);
      }

      if (accsRes.ok) {
        const accsData = await accsRes.json();
        if (accsData.accounts) setAccounts(accsData.accounts);
      }
    } catch (err) {
      console.warn('Error loading posts/accounts:', err);
    }
  };

  useEffect(() => {
    fetchPostsAndAccounts();
    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get('openComposer') === '1') {
        setEditingPost(null);
        setComposerOpen(true);
        window.history.replaceState(
          {},
          '',
          buildUrlWithParams(`${window.location.pathname}${window.location.search}`, {
            openComposer: null,
          })
        );
      }
    }
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.authenticated && data?.user?.role) {
          setUserRole(normalizeRole(data.user.role));
        }
      })
      .catch(() => {});

    const handleUpdate = () => fetchPostsAndAccounts();
    window.addEventListener('posts-updated', handleUpdate);
    return () => window.removeEventListener('posts-updated', handleUpdate);
  }, []);

  const handleClientDecision = async (post: Post, decision: 'approved' | 'draft') => {
    try {
      const res = await fetch('/api/posts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: post.id, status: decision }),
      });
      if (res.ok) {
        setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, status: decision } : p)));
        if (selectedPost?.id === post.id) {
          setSelectedPost({ ...selectedPost, status: decision });
        }
        setActionMessage(
          decision === 'approved'
            ? '✓ Publication approuvée avec succès !'
            : '✓ Publication renvoyée en brouillon pour révision.'
        );
        setTimeout(() => setActionMessage(null), 3500);
      }
    } catch {
      // ignore
    }
  };

  const handleSavePost = async (newPost: Omit<Post, 'id' | 'created_at'>) => {
    setErrorBanner(null);
    try {
      const res = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPost),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de la programmation de la publication');
      }
      if (data.post) {
        setPosts((prev) => [data.post, ...prev]);
      }
      if (data.publishFailed) {
        setErrorBanner(data.error || 'Échec de publication sur le réseau cible.');
      } else if (data.warning) {
        setActionMessage(`ℹ️ ${data.warning}`);
        setTimeout(() => setActionMessage(null), 6000);
      } else {
        setActionMessage(
          data.post?.status === 'published'
            ? '✓ Publication diffusée avec succès sur vos réseaux !'
            : '✓ Publication créée et programmée avec succès !'
        );
        setTimeout(() => setActionMessage(null), 4000);
      }
      return data;
    } catch (err) {
      console.error('Failed to save post', err);
      throw err;
    }
  };

  const handleUpdatePost = async (updatedPost: Post) => {
    setErrorBanner(null);
    try {
      const cleanPayload = buildCleanPostUpdatePayload(updatedPost);
      const res = await fetch('/api/posts', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cleanPayload),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de la mise à jour de la publication');
      }

      const postResult = data.post || updatedPost;
      setPosts((prev) => prev.map((p) => (p.id === updatedPost.id ? postResult : p)));
      if (!data.publishFailed) {
        setEditingPost(null);
      }
      if (selectedPost?.id === updatedPost.id) {
        setSelectedPost(postResult);
      }
      if (data.publishFailed) {
        setErrorBanner(data.error || 'Échec de publication sur le réseau cible.');
      } else if (data.warning) {
        setActionMessage(`ℹ️ ${data.warning}`);
        setTimeout(() => setActionMessage(null), 6000);
      } else {
        setActionMessage(
          postResult.status === 'published'
            ? '✓ Publication diffusée en direct sur vos réseaux !'
            : '✓ Publication mise à jour avec succès !'
        );
        setTimeout(() => setActionMessage(null), 4000);
      }
      window.dispatchEvent(new Event('posts-updated'));
      return data;
    } catch (err) {
      console.error('Failed to update post:', err);
      throw err;
    }
  };

  const handlePublishNow = async (post: Post) => {
    if (!post.target_accounts || post.target_accounts.length === 0) {
      setErrorBanner('Aucun réseau cible sélectionné sur ce post. Cliquez sur « Modifier » pour choisir un réseau (ex : LinkedIn) avant de publier.');
      openEditModal(post);
      return;
    }
    setPublishingPostId(post.id);
    setErrorBanner(null);
    try {
      await handleUpdatePost({
        ...post,
        status: 'published',
        published_at: new Date().toISOString(),
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors de la publication');
    } finally {
      setPublishingPostId(null);
    }
  };

  const handleGenerateSectorCalendar = async () => {
    setIsGeneratingCalendar(true);
    try {
      const templates = (SECTOR_DATA[selectedSector] || SECTOR_DATA['ecommerce']).slice(0, selectedFrequency);
      const newPostsCreated: Post[] = [];

      for (let i = 0; i < templates.length; i++) {
        const t = templates[i];
        const sched = new Date();
        sched.setDate(sched.getDate() + (i + 1));
        sched.setHours(10, 0, 0, 0);

        const mappedTargets = t.platforms.map((plat) => {
          const acc = accounts.find((a) => a.platform === plat);
          return acc ? acc.id : `platform:${plat}`;
        });

        const newPost = {
          workspace_id: accounts[0]?.workspace_id || '00000000-0000-0000-0000-000000000000',
          author_name: 'PulseAI Calendrier',
          content: `${t.hook}\n\n${t.content}\n\n${t.cta}`,
          post_type: 'post' as const,
          media_urls: [],
          target_accounts: mappedTargets.length > 0 ? mappedTargets : ['platform:instagram'],
          status: 'scheduled' as const,
          scheduled_for: sched.toISOString(),
        };

        try {
          const res = await fetch('/api/posts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(newPost),
          });
          if (res.ok) {
            const data = await res.json();
            if (data.post) newPostsCreated.push(data.post);
          }
        } catch (e) {
          console.warn('Could not post to api', e);
        }
      }

      if (newPostsCreated.length > 0) {
        setPosts((prev) => [...newPostsCreated, ...prev]);
        setActionMessage(`✓ Calendrier IA généré : ${newPostsCreated.length} publications Social Selling ajoutées !`);
      } else {
        setActionMessage(`✓ Calendrier généré avec succès !`);
      }
      setTimeout(() => setActionMessage(null), 4500);
      window.dispatchEvent(new Event('posts-updated'));
      setCalendarGeneratorOpen(false);
    } catch (err) {
      console.error('Error generating calendar:', err);
      alert('Erreur lors de la génération du calendrier.');
    } finally {
      setIsGeneratingCalendar(false);
    }
  };

  const handleDeletePost = async (id: string) => {
    if (!confirm('Êtes-vous sûr de vouloir supprimer définitivement cette publication ?')) {
      return;
    }

    try {
      const res = await fetch(`/api/posts?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });

      if (res.ok) {
        setPosts((prev) => prev.filter((p) => p.id !== id));
        if (selectedPost?.id === id) {
          setSelectedPost(null);
        }
        setActionMessage('✓ Publication supprimée de la base de données.');
        setTimeout(() => setActionMessage(null), 3500);
        window.dispatchEvent(new Event('posts-updated'));
      }
    } catch (err) {
      console.error('Failed to delete post:', err);
    }
  };

  const openEditModal = (post: Post) => {
    setSelectedPost(null);
    setEditingPost(post);
    setComposerOpen(true);
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'published':
        return {
          label: 'Publié',
          className: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
        };
      case 'approved':
        return {
          label: 'Approuvé',
          className: 'bg-indigo-50 text-indigo-700 border border-indigo-200',
        };
      case 'scheduled':
        return {
          label: 'Programmé',
          className: 'bg-violet-50 text-[#7C3AED] border border-violet-200',
        };
      case 'draft':
        return {
          label: 'Brouillon',
          className: 'bg-slate-100 text-slate-700 border border-slate-200',
        };
      case 'failed':
        return {
          label: 'Échec',
          className: 'bg-rose-50 text-rose-700 border border-rose-200',
        };
      default:
        return {
          label: status,
          className: 'bg-slate-100 text-slate-700 border border-slate-200',
        };
    }
  };

  const getPlatformPillClass = (plat: string) => {
    switch (plat) {
      case 'linkedin':
        return 'bg-sky-50 text-sky-700 border-sky-200';
      case 'instagram':
        return 'bg-pink-50 text-pink-700 border-pink-200';
      case 'facebook':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'tiktok':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'twitter':
        return 'bg-slate-100 text-slate-800 border-slate-300';
      default:
        return 'bg-violet-50 text-[#7C3AED] border-violet-200';
    }
  };

  const postMatchesPlatform = (post: Post, plat: string): boolean => {
    if (plat === 'all') return true;
    const targets = post.target_accounts || [];
    if (targets.includes(`platform:${plat}`)) return true;
    if (post.target_platforms?.includes(plat)) return true;
    if (post.target_snapshots?.some((s) => s.platform === plat)) return true;
    const matchingAccounts = accounts.filter((a) => targets.includes(a.id));
    return matchingAccounts.some((a) => a.platform === plat);
  };

  const filteredPosts = posts.filter((post) => {
    if (!postMatchesPlatform(post, platformFilter)) return false;
    if (statusFilter !== 'all' && post.status !== statusFilter) return false;
    return true;
  });

  const statusCounts = {
    all: posts.length,
    scheduled: posts.filter((p) => p.status === 'scheduled').length,
    approved: posts.filter((p) => p.status === 'approved').length,
    published: posts.filter((p) => p.status === 'published').length,
    draft: posts.filter((p) => p.status === 'draft').length,
    failed: posts.filter((p) => p.status === 'failed').length,
  };

  const handleDispatchDuePosts = async () => {
    setIsDispatchingDue(true);
    setErrorBanner(null);
    try {
      const res = await fetch('/api/posts/dispatch-due', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de l’envoi des publications échues.');
      }
      await fetchPostsAndAccounts();
      window.dispatchEvent(new Event('posts-updated'));
      if (data.published > 0 || data.failed > 0) {
        setActionMessage(
          `✓ Traitement terminé : ${data.published} publiée(s)${data.failed > 0 ? `, ${data.failed} en échec` : ''}.`
        );
      } else {
        setActionMessage('ℹ️ Aucune publication échue en attente pour le moment.');
      }
      setTimeout(() => setActionMessage(null), 5000);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Erreur lors du traitement des posts échus');
    } finally {
      setIsDispatchingDue(false);
    }
  };

  const duePostsCount = posts.filter((p) => {
    if (p.status !== 'scheduled' && p.status !== 'approved') return false;
    const ts = Date.parse(p.scheduled_for);
    return Number.isFinite(ts) && ts <= Date.now();
  }).length;

  const isVideoMedia = (url: string) =>
    url.endsWith('.mp4') || url.endsWith('.webm') || url.endsWith('.mov') || url.startsWith('data:video/');

  return (
    <div className="space-y-5 max-w-7xl mx-auto pb-20 text-slate-800">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-[#1E1B4B] flex items-center gap-2 font-fredoka">
            <Calendar className="w-6 h-6 text-[#7C3AED]" />
            <span>Planificateur &amp; Publications</span>
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Pilotez votre calendrier éditorial, vos publications en direct et votre file d&apos;attente multi-réseaux.
          </p>
          <span className="inline-flex items-center gap-1.5 mt-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            Envoi auto actif (toutes les 5 min)
          </span>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {capabilities.canPublishDirectly && duePostsCount > 0 && (
            <button
              type="button"
              disabled={isDispatchingDue}
              onClick={handleDispatchDuePosts}
              className="flex items-center gap-1.5 py-2 px-3.5 rounded-2xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
            >
              {isDispatchingDue ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Publier les posts échus ({duePostsCount})</span>
            </button>
          )}
          <div className="flex items-center p-1 bg-white border border-violet-100 rounded-2xl shadow-xs">
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'calendar'
                  ? 'bg-[#7C3AED] text-white shadow-sm'
                  : 'text-slate-600 hover:text-[#1E1B4B]'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Calendrier</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-[#7C3AED] text-white shadow-sm'
                  : 'text-slate-600 hover:text-[#1E1B4B]'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>File d&apos;attente ({posts.length})</span>
            </button>
          </div>

          {capabilities.canCreateDrafts && (
            <>
              <button
                type="button"
                onClick={() => setCalendarGeneratorOpen(true)}
                className="flex items-center gap-2 py-2 px-3.5 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-pink-600 hover:opacity-95 text-white text-xs font-bold shadow-md shadow-violet-600/20 active:scale-95 transition-all cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-300" />
                <span>Calendrier IA</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditingPost(null);
                  setComposerOpen(true);
                }}
                className="clay-btn-gradient flex items-center gap-2 py-2 px-4 text-white text-xs font-bold shadow-md active:scale-95 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Nouveau Post</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Feedback & Error Alerts */}
      {actionMessage && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{actionMessage}</span>
          </div>
          <button type="button" onClick={() => setActionMessage(null)} className="text-emerald-700 font-bold px-2 cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {errorBanner && (
        <div role="alert" className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)} className="text-rose-700 font-bold px-2 cursor-pointer">
            ✕
          </button>
        </div>
      )}

      {/* Status KPI Filter Pills */}
      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
        {[
          { id: 'all', label: 'Tous', count: statusCounts.all },
          { id: 'scheduled', label: 'Programmés', count: statusCounts.scheduled },
          { id: 'approved', label: 'Approuvés', count: statusCounts.approved },
          { id: 'published', label: 'Publiés', count: statusCounts.published },
          { id: 'draft', label: 'Brouillons', count: statusCounts.draft },
          { id: 'failed', label: 'Échecs', count: statusCounts.failed },
        ].map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => setStatusFilter(st.id)}
            className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
              statusFilter === st.id
                ? 'bg-[#7C3AED] text-white border-[#7C3AED] shadow-md shadow-violet-600/20'
                : 'bg-white text-slate-700 border-violet-100 hover:border-violet-300 shadow-2xs'
            }`}
          >
            <p className={`text-[10px] font-bold uppercase tracking-wider ${statusFilter === st.id ? 'text-violet-100' : 'text-slate-400'}`}>
              {st.label}
            </p>
            <p className="text-lg font-black mt-0.5">{st.count}</p>
          </button>
        ))}
      </div>

      {/* Platform Filter Bar (High-Contrast Claymorphic) */}
      <div className="clay-card p-3.5 flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5 pl-1 pr-1">
          <Filter className="w-3.5 h-3.5 text-[#7C3AED]" />
          <span>Filtrer par réseau :</span>
        </span>
        {['all', 'linkedin', 'instagram', 'facebook', 'tiktok', 'twitter', 'pinterest', 'youtube', 'threads', 'whatsapp'].map((plat) => {
          const count = posts.filter((p) => postMatchesPlatform(p, plat)).length;
          return (
            <button
              key={plat}
              type="button"
              onClick={() => setPlatformFilter(plat)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize transition-all cursor-pointer inline-flex items-center gap-1.5 ${
                platformFilter === plat
                  ? 'bg-[#7C3AED] text-white shadow-sm'
                  : 'text-slate-700 bg-slate-50 hover:bg-violet-50 border border-slate-200'
              }`}
            >
              <span>{plat === 'all' ? 'Tous les réseaux' : plat === 'twitter' ? 'X' : plat}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full ${
                  platformFilter === plat ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-600'
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Main Content: Calendar vs Queue List */}
      {viewMode === 'calendar' ? (
        <CalendarView
          posts={filteredPosts}
          accounts={accounts}
          onNewPostWithDate={() => {
            setEditingPost(null);
            setComposerOpen(true);
          }}
          onSelectPost={(post) => setSelectedPost(post)}
        />
      ) : (
        <div className="space-y-4">
          {filteredPosts.length === 0 ? (
            <div className="clay-card py-14 px-8 text-center space-y-3 border border-dashed border-violet-200">
              <div className="w-12 h-12 rounded-2xl bg-violet-100 text-[#7C3AED] mx-auto flex items-center justify-center">
                <Calendar className="w-6 h-6" />
              </div>
              <h4 className="text-base font-extrabold text-[#1E1B4B]">
                {posts.length > 0
                  ? 'Aucune publication ne correspond à ce filtre'
                  : 'File de publication vide'}
              </h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
                {posts.length > 0
                  ? 'Certaines publications existantes n’ont pas encore ce réseau assigné ou ont un autre statut. Affichez tous les réseaux pour les assigner en 1 clic.'
                  : 'Commencez à planifier ou publier votre contenu multi-réseaux dès maintenant.'}
              </p>
              <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                {posts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPlatformFilter('all');
                      setStatusFilter('all');
                    }}
                    className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs cursor-pointer"
                  >
                    Afficher tous les réseaux ({posts.length})
                  </button>
                )}
                {capabilities.canCreateDrafts && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPost(null);
                      setComposerOpen(true);
                    }}
                    className="clay-btn-gradient inline-flex items-center gap-2 px-4 py-2 text-white font-bold text-xs shadow-md cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Créer une publication</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            filteredPosts.map((post) => {
              const targets = post.target_accounts || [];
              const targetAccs = accounts.filter((a) => targets.includes(a.id));
              const plannedPlatforms = targets
                .filter((t) => t.startsWith('platform:'))
                .map((t) => t.replace('platform:', ''));
              const statusInfo = getStatusBadge(post.status);
              const firstMedia = post.media_urls?.[0];
              const isPublishingThis = publishingPostId === post.id;

              return (
                <div
                  key={post.id}
                  className="clay-card p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 hover:border-violet-300 transition-all"
                >
                  <div className="flex items-start gap-4 flex-1 min-w-0 w-full">
                    {firstMedia ? (
                      isVideoMedia(firstMedia) ? (
                        <div className="w-24 h-24 rounded-2xl bg-slate-900 text-violet-300 shrink-0 flex flex-col items-center justify-center border border-violet-200">
                          <Film className="w-7 h-7" />
                          <span className="text-[10px] font-bold uppercase mt-1">Vidéo</span>
                        </div>
                      ) : (
                        <img
                          src={firstMedia}
                          alt="Media"
                          className="w-24 h-24 rounded-2xl object-cover shrink-0 border border-violet-100 shadow-xs bg-slate-100"
                        />
                      )
                    ) : (
                      <div className="w-24 h-24 rounded-2xl bg-violet-50 shrink-0 flex flex-col items-center justify-center text-[11px] text-[#7C3AED] font-bold border border-violet-100">
                        <span>Texte</span>
                        <span className="text-[10px] font-medium text-slate-500">seul</span>
                      </div>
                    )}

                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className="text-xs font-bold text-[#7C3AED] inline-flex items-center gap-1"
                          suppressHydrationWarning={true}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <FormattedDate date={post.scheduled_for} formatType="full" />
                        </span>

                        <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full ${statusInfo.className}`}>
                          {statusInfo.label}
                        </span>

                        <div className="flex items-center gap-1.5 sm:ml-auto flex-wrap">
                          {targetAccs.map((a) => (
                            <span
                              key={a.id}
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase border ${getPlatformPillClass(a.platform)}`}
                            >
                              {a.platform === 'twitter' ? 'X' : a.platform} • {a.account_name}
                            </span>
                          ))}
                          {plannedPlatforms.map((plat) => (
                            <span
                              key={`planned-${plat}`}
                              className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase border ${getPlatformPillClass(plat)}`}
                            >
                              {plat === 'twitter' ? 'X' : plat} (Planifié)
                            </span>
                          ))}
                          {targetAccs.length === 0 &&
                            plannedPlatforms.length === 0 &&
                            (post.target_snapshots && post.target_snapshots.length > 0
                              ? post.target_snapshots.map((snap) => (
                                  <span
                                    key={`snap-${snap.id}`}
                                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase border ${getPlatformPillClass(snap.platform)}`}
                                  >
                                    {snap.platform === 'twitter' ? 'X' : snap.platform} • {snap.account_name}
                                  </span>
                                ))
                              : (post.target_platforms || []).map((plat) => (
                                  <span
                                    key={`plat-${plat}`}
                                    className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full uppercase border ${getPlatformPillClass(plat)}`}
                                  >
                                    {plat === 'twitter' ? 'X' : plat}
                                  </span>
                                )))}
                          {targetAccs.length === 0 &&
                            plannedPlatforms.length === 0 &&
                            (!post.target_snapshots || post.target_snapshots.length === 0) &&
                            (!post.target_platforms || post.target_platforms.length === 0) && (
                            <button
                              type="button"
                              onClick={() => openEditModal(post)}
                              className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 cursor-pointer"
                            >
                              + Assigner un réseau
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm text-slate-800 leading-relaxed font-medium whitespace-pre-line">
                        {post.content}
                      </p>

                      {post.first_comment && (
                        <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-1.5">
                          <strong className="text-[#1E1B4B]">1er commentaire :</strong> {post.first_comment}
                        </p>
                      )}

                      {post.error_message && (
                        <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-1.5 font-semibold">
                          ⚠️ {post.error_message}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* High-Contrast Action Buttons */}
                  <div className="flex items-center gap-2 self-end lg:self-center shrink-0 flex-wrap">
                    {capabilities.canPublishDirectly && post.status !== 'published' && (
                      <button
                        type="button"
                        disabled={isPublishingThis}
                        onClick={() => handlePublishNow(post)}
                        className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white shadow-sm transition-colors cursor-pointer"
                      >
                        {isPublishingThis ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>{isPublishingThis ? 'Diffusion...' : 'Publier'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedPost(post)}
                      className="flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#7C3AED]" />
                      <span>Aperçu</span>
                    </button>

                    {capabilities.canApproveOrRejectPosts && post.status !== 'published' && (
                      <>
                        <button
                          type="button"
                          data-testid={`approve-post-${post.id}`}
                          onClick={() => handleClientDecision(post, 'approved')}
                          className="flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 transition-colors cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approuver</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`reject-post-${post.id}`}
                          onClick={() => handleClientDecision(post, 'draft')}
                          className="flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 transition-colors cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Rejeter</span>
                        </button>
                      </>
                    )}

                    {capabilities.canCreateDrafts && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(post)}
                          className="flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-[#7C3AED] transition-colors cursor-pointer"
                        >
                          <FileEdit className="w-3.5 h-3.5" />
                          <span>Modifier</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePost(post.id)}
                          className="flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Supprimer</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Selected Post Detail Modal (High-Contrast Light Theme) */}
      {selectedPost && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <div className="w-full max-w-lg bg-white border border-violet-100 rounded-3xl p-6 shadow-2xl space-y-4 text-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="font-extrabold text-base text-[#1E1B4B]">
                Détails de la publication
              </h3>
              <button
                type="button"
                onClick={() => setSelectedPost(null)}
                className="text-slate-400 hover:text-slate-700 text-sm font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-600 flex-wrap gap-2">
                <span>
                  Statut :{' '}
                  <strong className={`font-bold px-2 py-0.5 rounded-full text-[10px] ${getStatusBadge(selectedPost.status).className}`}>
                    {getStatusBadge(selectedPost.status).label}
                  </strong>
                </span>
                <span suppressHydrationWarning>
                  Prévu pour : <strong className="text-[#1E1B4B]"><FormattedDate date={selectedPost.scheduled_for} formatType="datetime" /></strong>
                </span>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200">
                <p className="text-xs text-slate-800 leading-relaxed whitespace-pre-wrap font-medium">
                  {selectedPost.content}
                </p>
              </div>

              {selectedPost.first_comment && (
                <div className="p-3 rounded-xl bg-violet-50/70 border border-violet-100">
                  <p className="text-[11px] text-slate-700">
                    <strong className="text-[#1E1B4B]">1er commentaire :</strong> {selectedPost.first_comment}
                  </p>
                </div>
              )}

              {selectedPost.error_message && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
                  ⚠️ {selectedPost.error_message}
                </div>
              )}

              {selectedPost.media_urls.length > 0 && (
                <div className="rounded-2xl overflow-hidden aspect-video border border-slate-200 bg-slate-950">
                  {isVideoMedia(selectedPost.media_urls[0]) ? (
                    <video src={selectedPost.media_urls[0]} controls className="w-full h-full object-contain" />
                  ) : (
                    <img src={selectedPost.media_urls[0]} alt="Media" className="w-full h-full object-cover" />
                  )}
                </div>
              )}
            </div>

            {/* Modal Actions: Delete, Publish Now, Edit, Close */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => handleDeletePost(selectedPost.id)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Supprimer</span>
              </button>

              <div className="flex items-center gap-2 flex-wrap">
                {capabilities.canPublishDirectly && selectedPost.status !== 'published' && (
                  <button
                    type="button"
                    disabled={publishingPostId === selectedPost.id}
                    onClick={() => handlePublishNow(selectedPost)}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{publishingPostId === selectedPost.id ? 'Diffusion...' : 'Publier maintenant'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEditModal(selectedPost)}
                  className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white shadow-sm transition-all cursor-pointer"
                >
                  <FileEdit className="w-3.5 h-3.5" />
                  <span>Modifier</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedPost(null)}
                  className="px-4 py-2 text-xs font-bold rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Calendar AI Generator Modal */}
      {calendarGeneratorOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in overflow-y-auto">
          <div className="w-full max-w-xl bg-slate-900 border border-violet-500/40 rounded-3xl shadow-2xl overflow-hidden flex flex-col my-8">
            {/* Header */}
            <div className="p-6 bg-gradient-to-r from-violet-600 via-fuchsia-600 to-pink-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center font-bold text-lg shadow-inner">
                  <Sparkles className="w-6 h-6 text-amber-300" />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider bg-black/30 px-2 py-0.5 rounded-full">
                    Social Selling Automatisé
                  </span>
                  <h3 className="text-base font-bold leading-tight mt-0.5">
                    Générateur de Calendrier Éditorial IA
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCalendarGeneratorOpen(false)}
                className="p-1 rounded-full bg-black/20 hover:bg-black/40 text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 text-xs text-slate-300">
              {/* Sector Selector */}
              <div className="space-y-2">
                <label className="font-bold text-white flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-violet-400" />
                  1. Choisissez votre Secteur d&apos;Activité :
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'ecommerce', label: 'E-Commerce & Vente', icon: '🛍️' },
                    { id: 'restaurant', label: 'Restauration & Food', icon: '🍽️' },
                    { id: 'b2b', label: 'B2B & Agence Web', icon: '💼' },
                    { id: 'realestate', label: 'Immobilier & Bâtiment', icon: '🏡' },
                    { id: 'beauty', label: 'Beauté & Cosmétiques', icon: '✨' },
                    { id: 'coaching', label: 'Formation & Coaching', icon: '🎓' },
                  ].map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSelectedSector(s.id)}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex flex-col gap-1 ${selectedSector === s.id
                        ? 'bg-violet-600/20 border-violet-500 text-white ring-1 ring-violet-500'
                        : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                        }`}
                    >
                      <span className="text-lg">{s.icon}</span>
                      <span className="font-bold text-[11px] leading-tight">{s.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Commercial Objective */}
              <div className="space-y-2">
                <label className="font-bold text-white flex items-center gap-2">
                  <Target className="w-4 h-4 text-fuchsia-400" />
                  2. Objectif Commercial Prioritaire :
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'sales', label: 'Vente Directe & DMs', desc: 'Appels à l\'action vers WhatsApp / Pulse Pages' },
                    { id: 'authority', label: 'Notoriété & Confiance', desc: 'Cas clients, coulisses, preuves sociales' },
                    { id: 'engagement', label: 'Engagement & Débat', desc: 'Questions ouvertes, sondages, interactions' },
                  ].map((obj) => (
                    <button
                      key={obj.id}
                      type="button"
                      onClick={() => setSelectedObjective(obj.id)}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${selectedObjective === obj.id
                        ? 'bg-fuchsia-600/20 border-fuchsia-500 text-white ring-1 ring-fuchsia-500'
                        : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                        }`}
                    >
                      <span className="font-bold text-[11px] block text-white">{obj.label}</span>
                      <span className="text-[10px] text-slate-400 leading-tight block mt-0.5">{obj.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Frequency */}
              <div className="space-y-2">
                <label className="font-bold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-pink-400" />
                  3. Fréquence de Publication :
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedFrequency(3)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${selectedFrequency === 3
                      ? 'bg-pink-600/20 border-pink-500 text-white ring-1 ring-pink-500'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                  >
                    <span className="font-bold text-[11px] block text-white">3 Posts (Hebdo Express)</span>
                    <span className="text-[10px] text-slate-400 leading-tight block mt-0.5">
                      Lundi, Mercredi, Vendredi (Idéal pour débuter)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedFrequency(7)}
                    className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${selectedFrequency === 7
                      ? 'bg-pink-600/20 border-pink-500 text-white ring-1 ring-pink-500'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                      }`}
                  >
                    <span className="font-bold text-[11px] block text-white">7 Posts (Semaine Complète)</span>
                    <span className="text-[10px] text-slate-400 leading-tight block mt-0.5">
                      1 post par jour avec rotation multi-réseaux
                    </span>
                  </button>
                </div>
              </div>

              {/* Summary note */}
              <div className="p-3.5 rounded-2xl bg-violet-950/40 border border-violet-800/40 text-[11px] text-slate-300">
                <span className="font-bold text-violet-300 block mb-0.5">
                  ⚡ Intégration Social Selling PulseSocial :
                </span>
                Chaque post généré inclut une accroche forte, un corps de texte adapté à votre marché et un appel à l&apos;action commercial vers WhatsApp, votre Pulse Page ou votre messagerie.
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-6 bg-slate-950/80 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setCalendarGeneratorOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs transition-colors cursor-pointer"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={handleGenerateSectorCalendar}
                disabled={isGeneratingCalendar}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-pink-600 hover:opacity-90 text-white font-bold text-xs shadow-lg shadow-violet-600/30 transition-all cursor-pointer disabled:opacity-50"
              >
                {isGeneratingCalendar ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Génération et programmation...</span>
                  </>
                ) : (
                  <>
                    <Wand2 className="w-4 h-4 text-amber-300" />
                    <span>Générer {selectedFrequency} Publications en 1 Clic</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Composer / Edit Modal */}
      <ComposerModal
        isOpen={composerOpen}
        onClose={() => {
          setComposerOpen(false);
          setEditingPost(null);
        }}
        accounts={accounts}
        onSavePost={handleSavePost}
        editingPost={editingPost}
        onUpdatePost={handleUpdatePost}
      />
    </div>
  );
}
