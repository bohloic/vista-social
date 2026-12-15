'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  Calendar,
  Inbox,
  BarChart3,
  Radio,
  Star,
  Globe2,
  Settings,
  PlusCircle,
  CreditCard,
  LogOut,
  X,
  Briefcase,
  Layers,
  ShieldCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Bell,
  MessageSquare,
  Sparkles,
  Lock,
} from 'lucide-react';
import { ClayPiggyBankIcon } from '@/components/Clay3DIcons';
import {
  canAccessRoute,
  getRoleCapabilities,
  normalizeRole,
  ROLE_BADGE_STYLES,
  ROLE_LABELS,
  UserRole,
} from '@/lib/permissions';
import {
  AccessTier,
  FeatureKey,
  getRequiredFeatureForRoute,
} from '@/lib/entitlements';

interface SidebarProps {
  onOpenComposer?: () => void;
  isOpen?: boolean;
  onClose?: () => void;
}

interface SidebarUser {
  fullName: string;
  email: string;
  avatarUrl?: string;
  workspaceName: string;
  badgeLabel: string;
  accessTier: AccessTier;
  trialDaysRemaining: number;
  isExpired: boolean;
  isWorkspaceOwner: boolean;
  canMutateOwnWorkspace: boolean;
  features: Partial<Record<FeatureKey, boolean>>;
}

const navItems = [
  { href: '/', label: 'Tableau de bord', icon: LayoutDashboard },
  { href: '/chat', label: 'Copilote Vocal', icon: Layers, badge: 'Vocal' },
  { href: '/publish', label: 'Planificateur', icon: Calendar, badge: 'Smart' },
  { href: '/studio', label: 'Studio Motion IA', icon: Sparkles, badge: 'Studio' },
  { href: '/inbox', label: 'Boîte de réception', icon: Inbox },
  { href: '/crm', label: 'Pipeline CRM', icon: Briefcase, badge: 'Kanban' },
  { href: '/analytics', label: 'Analytics', icon: BarChart3 },
  { href: '/listening', label: 'Listening', icon: Radio },
  { href: '/reviews', label: 'Avis Clients', icon: Star },
  { href: '/pulse-pages', label: 'Pulse Pages', icon: Globe2 },
  { href: '/billing', label: 'Abonnement', icon: CreditCard, badge: 'FCFA' },
  { href: '/settings', label: 'Paramètres', icon: Settings },
];

const QUICK_SEARCH_ITEMS = [
  { label: 'Tableau de bord', href: '/', icon: LayoutDashboard },
  { label: 'Planificateur', href: '/publish', icon: Calendar },
  { label: 'Studio Motion IA', href: '/studio', icon: Sparkles },
  { label: 'Boîte de réception', href: '/inbox', icon: MessageSquare },
  { label: 'Pipeline CRM', href: '/crm', icon: Briefcase },
  { label: 'Analytics', href: '/analytics', icon: BarChart3 },
  { label: 'Listening & Veille', href: '/listening', icon: Radio },
  { label: 'Avis Clients', href: '/reviews', icon: Star },
  { label: 'Pulse Pages', href: '/pulse-pages', icon: Globe2 },
  { label: 'Abonnements & MoMo', href: '/billing', icon: CreditCard },
  { label: 'Paramètres & Profil', href: '/settings', icon: Settings },
];

export function Sidebar({ onOpenComposer, isOpen = false, onClose }: SidebarProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [role, setRole] = useState<UserRole | null>(null);
  const [roleLoaded, setRoleLoaded] = useState<boolean>(false);
  const [userInfo, setUserInfo] = useState<SidebarUser>({
    fullName: 'Utilisateur',
    email: '',
    avatarUrl: '',
    workspaceName: 'Mon Espace',
    badgeLabel: 'FREE',
    accessTier: 'free',
    trialDaysRemaining: 0,
    isExpired: false,
    isWorkspaceOwner: false,
    canMutateOwnWorkspace: false,
    features: {},
  });
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [notifOpen, setNotifOpen] = useState<boolean>(false);

  const hydrateFromServer = useCallback(() => {
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.authenticated && data?.user) {
          const verifiedRole = normalizeRole(data.user.role);
          setRole(verifiedRole);
          setUserInfo({
            fullName: data.user.fullName || 'Utilisateur',
            email: data.user.email || '',
            avatarUrl: data.user.avatarUrl || '',
            workspaceName: data.user.workspace?.name || 'Mon Espace',
            badgeLabel: data.user.badgeLabel || (verifiedRole === 'super_admin' ? 'SUPER' : 'FREE'),
            accessTier: data.user.accessTier || (verifiedRole === 'super_admin' ? 'super_admin' : 'free'),
            trialDaysRemaining: Number(data.user.trialDaysRemaining || 0),
            isExpired: Boolean(data.user.isExpired),
            isWorkspaceOwner: Boolean(data.user.isWorkspaceOwner),
            canMutateOwnWorkspace: Boolean(data.user.canMutateOwnWorkspace),
            features: data.user.features || {},
          });
          try {
            localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
          } catch {
            // ignore
          }
        }
        setRoleLoaded(true);
      })
      .catch(() => {
        setRoleLoaded(true);
      });
  }, []);

  useEffect(() => {
    try {
      const savedCollapsed = localStorage.getItem('pulsesocial_sidebar_collapsed');
      if (savedCollapsed === '1') setCollapsed(true);

      const savedUser = localStorage.getItem('pulsesocial_user');
      if (savedUser) {
        const parsed = JSON.parse(savedUser);
        if (parsed?.role) {
          setRole(normalizeRole(parsed.role));
          setRoleLoaded(true);
        }
        if (parsed?.fullName) {
          setUserInfo({
            fullName: parsed.fullName,
            email: parsed.email || '',
            avatarUrl: parsed.avatarUrl || '',
            workspaceName: parsed.workspace?.name || parsed.workspaceName || 'Mon Espace',
            badgeLabel: parsed.badgeLabel || 'FREE',
            accessTier: parsed.accessTier || 'free',
            trialDaysRemaining: Number(parsed.trialDaysRemaining || 0),
            isExpired: Boolean(parsed.isExpired),
            isWorkspaceOwner: Boolean(parsed.isWorkspaceOwner),
            canMutateOwnWorkspace: Boolean(parsed.canMutateOwnWorkspace),
            features: parsed.features || {},
          });
        }
      }
    } catch {
      // ignore
    }

    hydrateFromServer();
  }, [pathname, hydrateFromServer]);

  useEffect(() => {
    const onProfileUpdated = () => hydrateFromServer();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('profile-updated', onProfileUpdated);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('profile-updated', onProfileUpdated);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hydrateFromServer]);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('pulsesocial_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const effectiveRole: UserRole = role || 'client';
  const capabilities = getRoleCapabilities(effectiveRole);
  // Workspace owners in Trial/Free still see navigation links (locked items show Lock badge & open contextual paywall)
  const visibleNavItems = navItems.filter(
    (item) =>
      canAccessRoute(effectiveRole, item.href) ||
      (effectiveRole === 'client' && userInfo.isWorkspaceOwner)
  );
  const canSeeBilling = canAccessRoute(effectiveRole, '/billing');
  const canCreatePost = capabilities.canCreateDrafts || userInfo.canMutateOwnWorkspace;

  const badgeStyle =
    userInfo.accessTier === 'super_admin'
      ? 'bg-purple-50 text-purple-700 border-purple-200'
      : userInfo.accessTier === 'lifetime_free' || userInfo.badgeLabel === 'AGENCE'
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : userInfo.accessTier === 'paid'
          ? 'bg-violet-50 text-[#7C3AED] border-violet-200'
          : userInfo.accessTier === 'trial'
            ? 'bg-amber-50 text-amber-700 border-amber-200'
            : 'bg-slate-100 text-slate-600 border-slate-200';

  const roleDisplayLabel =
    effectiveRole === 'client' && userInfo.accessTier === 'trial'
      ? 'Essai Pro 7j'
      : effectiveRole === 'client' && userInfo.isWorkspaceOwner
        ? 'Titulaire Free'
        : ROLE_LABELS[effectiveRole];

  // On mobile drawer (isOpen), always render full width labels
  const isCompact = collapsed && !isOpen;

  const handleLinkClick = () => {
    if (onClose) onClose();
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      });
    } catch {
      // ignore
    } finally {
      if (typeof window !== 'undefined') {
        localStorage.clear();
        sessionStorage.clear();
        document.cookie.split(';').forEach((c) => {
          const name = c.split('=')[0]?.trim();
          if (name) {
            document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;max-age=0;path=/;SameSite=Lax`;
          }
        });
        window.location.replace('/login');
      }
    }
  };

  const initials = (userInfo.fullName || 'PS')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const filteredSearch = QUICK_SEARCH_ITEMS.filter(
    (item) =>
      canAccessRoute(effectiveRole, item.href) &&
      item.label.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <>
      {/* Mobile Backdrop overlay */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-sm lg:hidden transition-opacity animate-in fade-in"
          aria-hidden="true"
        />
      )}

      {/* Main Pro Collapsible Vertical Sidebar */}
      <aside
        className={`bg-white text-slate-700 h-screen sticky top-0 flex flex-col border-r border-violet-100 shadow-[0_10px_35px_rgba(124,58,237,0.05)] shrink-0 select-none z-50 transition-all duration-300 ease-in-out ${
          isOpen
            ? 'fixed inset-y-0 left-0 w-72 shadow-2xl translate-x-0'
            : `hidden lg:flex ${isCompact ? 'lg:w-[78px]' : 'lg:w-64'}`
        }`}
      >
        {/* Brand Header + Collapse Toggle */}
        <div
          className={`p-4 border-b border-violet-100/70 flex items-center ${
            isCompact ? 'flex-col gap-2.5' : 'justify-between gap-2'
          }`}
        >
          <Link href="/" onClick={handleLinkClick} className="flex items-center gap-2.5 min-w-0">
            <Image
              src="/logo.svg"
              alt="PulseSocial"
              width={36}
              height={36}
              className="w-9 h-9 object-contain drop-shadow-sm shrink-0"
              priority
            />
            {!isCompact && (
              <div className="min-w-0">
                <h1 className="font-fredoka font-semibold text-base text-[#1E1B4B] tracking-tight flex items-center gap-1">
                  <span>Pulse</span>
                  <span className="text-[#7C3AED]">Social</span>
                  {roleLoaded && (
                    <span
                      data-testid="sidebar-plan-badge"
                      className={`text-[9px] uppercase font-bold font-jakarta px-1.5 py-0.5 rounded-full border ${badgeStyle}`}
                    >
                      {userInfo.badgeLabel}
                    </span>
                  )}
                </h1>
                <div className="flex items-center gap-1 mt-0.5">
                  {roleLoaded ? (
                    <span
                      data-testid="sidebar-role-badge"
                      className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${ROLE_BADGE_STYLES[effectiveRole]}`}
                    >
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      <span>{roleDisplayLabel}</span>
                    </span>
                  ) : (
                    <span className="h-4 w-20 bg-slate-100 rounded-full animate-pulse inline-block" />
                  )}
                </div>
              </div>
            )}
          </Link>

          {/* Hidden role badge keeps data-testid accessible when collapsed */}
          {isCompact && roleLoaded && (
            <span data-testid="sidebar-role-badge" className="sr-only">
              {ROLE_LABELS[effectiveRole]}
            </span>
          )}

          {/* Desktop Collapse / Expand Button */}
          <button
            type="button"
            data-testid="sidebar-collapse-toggle"
            onClick={toggleCollapsed}
            title={isCompact ? 'Agrandir la barre latérale' : 'Réduire la barre latérale'}
            aria-label={isCompact ? 'Agrandir la barre latérale' : 'Réduire la barre latérale'}
            className="hidden lg:flex items-center justify-center w-8 h-8 rounded-xl text-slate-500 hover:text-[#7C3AED] hover:bg-violet-50 border border-slate-200/80 transition-colors cursor-pointer shrink-0"
          >
            {isCompact ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>

          {/* Mobile Close Drawer Button */}
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-xl text-slate-400 hover:text-[#1E1B4B] hover:bg-violet-50 lg:hidden cursor-pointer"
            aria-label="Fermer le menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Quick Utilities (Search Alt+K, Notifications & Nouveau Post) */}
        <div className={`px-3 pt-3 pb-2 space-y-2 ${isCompact ? 'flex flex-col items-center' : ''}`}>
          <div className={`flex items-center gap-1.5 w-full ${isCompact ? 'flex-col' : ''}`}>
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              title="Recherche rapide (Alt+K)"
              className={`flex items-center gap-2 rounded-xl bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/80 text-slate-500 text-xs font-medium transition-colors cursor-pointer ${
                isCompact ? 'w-11 h-10 justify-center' : 'flex-1 px-3 py-2 justify-between'
              }`}
            >
              <span className="flex items-center gap-2">
                <Search className="w-3.5 h-3.5 shrink-0" />
                {!isCompact && <span>Rechercher...</span>}
              </span>
              {!isCompact && (
                <kbd className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-400">
                  Alt+K
                </kbd>
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((prev) => !prev)}
                title="Statut système"
                aria-label="Statut système"
                className="w-10 h-10 rounded-xl bg-slate-100/90 hover:bg-slate-200/70 border border-slate-200/80 text-slate-600 flex items-center justify-center relative cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                <span className="w-2 h-2 rounded-full bg-emerald-500 absolute top-2 right-2" />
              </button>

              {notifOpen && (
                <div className="absolute left-0 lg:left-full lg:ml-2 top-full lg:top-0 mt-1 lg:mt-0 w-64 bg-white border border-slate-200 rounded-2xl shadow-xl p-3 z-50 text-xs space-y-2">
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-100">
                    <span className="font-bold text-slate-900">État Plateforme</span>
                    <span className="text-[10px] font-bold text-emerald-600">En ligne</span>
                  </div>
                  <p className="text-[11px] text-slate-600">
                    Base Supabase &amp; passerelle SasPay opérationnelles.
                  </p>
                </div>
              )}
            </div>
          </div>

          {canCreatePost && (
            <button
              type="button"
              onClick={() => {
                if (onOpenComposer) onOpenComposer();
                if (onClose) onClose();
              }}
              title="Nouveau Post (Alt+P)"
              className={`flex items-center justify-center gap-2 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white font-bold text-xs font-jakarta shadow-md shadow-violet-500/20 transition-all active:scale-[0.98] cursor-pointer ${
                isCompact ? 'w-11 h-11 p-0' : 'w-full py-2.5 px-4'
              }`}
            >
              <PlusCircle className="w-4 h-4 shrink-0" />
              {!isCompact && <span>Nouveau Post</span>}
            </button>
          )}
        </div>

        {/* Navigation Links */}
        <nav className="flex-1 px-2.5 py-2 space-y-1 overflow-y-auto" aria-label="Menu principal">
          {!roleLoaded ? (
            <div className="space-y-2 px-1 py-2">
              {[...Array(6)].map((_, idx) => (
                <div key={idx} className="h-10 rounded-2xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : (
            visibleNavItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              const requiredFeat = getRequiredFeatureForRoute(item.href);
              const isFeatureLocked = Boolean(
                roleLoaded &&
                  requiredFeat &&
                  Object.keys(userInfo.features).length > 0 &&
                  userInfo.features[requiredFeat] === false
              );

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={handleLinkClick}
                  title={isCompact ? item.label : undefined}
                  className={`min-h-[42px] flex items-center rounded-2xl text-xs font-semibold font-jakarta transition-all duration-200 ${
                    isCompact ? 'justify-center px-2 py-2.5' : 'justify-between px-3.5 py-2.5'
                  } ${
                    isActive
                      ? 'bg-[#7C3AED] text-white shadow-md shadow-violet-500/20'
                      : isFeatureLocked
                        ? 'text-slate-400 hover:text-slate-700 hover:bg-slate-100/80'
                        : 'text-slate-600 hover:text-[#1E1B4B] hover:bg-violet-50/70'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : isFeatureLocked ? 'text-slate-400' : 'text-slate-500'}`} />
                    {!isCompact && <span className="truncate">{item.label}</span>}
                  </div>
                  {!isCompact && isFeatureLocked ? (
                    <Lock className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-white/80' : 'text-amber-500'}`} />
                  ) : (
                    !isCompact &&
                    item.badge && (
                      <span
                        className={`text-[9px] font-bold font-jakarta px-2 py-0.5 rounded-full shrink-0 ${
                          isActive
                            ? 'bg-white/20 text-white'
                            : item.badge === 'Smart'
                            ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                            : item.badge === 'Vocal'
                            ? 'bg-purple-50 text-purple-600 border border-purple-200'
                            : item.badge === 'FCFA'
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : 'bg-violet-50 text-[#7C3AED] border border-violet-200'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )
                  )}
                </Link>
              );
            })
          )}
        </nav>

        {/* Dynamic Subscription / Trial Promo Card */}
        {!isCompact &&
          canSeeBilling &&
          userInfo.accessTier !== 'super_admin' &&
          userInfo.accessTier !== 'lifetime_free' && (
            <div className="p-4 mx-3 mb-2 rounded-2xl bg-gradient-to-br from-[#7C3AED] via-[#6D28D9] to-[#1E1B4B] text-white shadow-lg shadow-violet-500/20 relative overflow-hidden shrink-0">
              <div className="flex items-start justify-between">
                <div className="space-y-1 max-w-[140px]">
                  <p className="text-[11px] font-bold text-violet-200 uppercase tracking-wider font-jakarta">
                    {userInfo.accessTier === 'trial'
                      ? `Essai Pro • J-${userInfo.trialDaysRemaining}`
                      : userInfo.accessTier === 'paid'
                        ? `Formule ${userInfo.badgeLabel}`
                        : userInfo.isExpired
                          ? 'Essai Expiré'
                          : 'Plan Gratuit'}
                  </p>
                  <h4 className="text-xs font-black font-fredoka leading-tight">
                    {userInfo.accessTier === 'trial'
                      ? 'Gardez l’accès Pro'
                      : userInfo.accessTier === 'paid'
                        ? 'Abonnement Actif'
                        : 'Débloquez PulseSocial'}
                  </h4>
                  <p className="text-[10px] text-violet-200/90 leading-tight font-jakarta">
                    {userInfo.accessTier === 'trial'
                      ? 'Sinon retour automatique au Plan Gratuit'
                      : userInfo.accessTier === 'paid'
                        ? 'Mobile Money & Carte SasPay'
                        : 'IA, Inbox, CRM & Réseaux'}
                  </p>
                </div>
                <ClayPiggyBankIcon className="w-12 h-12 shrink-0 drop-shadow-md" />
              </div>
              <Link
                href="/billing"
                onClick={handleLinkClick}
                className="mt-3 block w-full py-1.5 px-3 rounded-xl bg-white text-[#7C3AED] hover:bg-violet-50 text-[11px] font-bold font-jakarta shadow-sm transition-colors text-center cursor-pointer"
              >
                {userInfo.accessTier === 'paid'
                  ? 'Gérer mon abonnement'
                  : 'Souscrire à un abonnement'}
              </Link>
            </div>
          )}

        {/* User Account Footer & Logout */}
        <div className="p-3 border-t border-slate-100 space-y-2 shrink-0">
          <Link
            href="/settings?tab=profile"
            onClick={handleLinkClick}
            title={userInfo.fullName}
            className={`flex items-center gap-2.5 p-1.5 rounded-xl hover:bg-slate-50 transition-colors ${
              isCompact ? 'justify-center' : ''
            }`}
          >
            {userInfo.avatarUrl ? (
              <img
                src={userInfo.avatarUrl}
                alt={userInfo.fullName}
                className="w-8 h-8 rounded-full object-cover ring-2 ring-violet-100 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-gradient-to-tr from-[#6366F1] via-[#8B5CF6] to-[#EC4899] text-white font-black flex items-center justify-center text-[11px] shrink-0">
                {initials}
              </div>
            )}
            {!isCompact && (
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 truncate">{userInfo.fullName}</p>
                <p className="text-[10px] text-slate-500 truncate">{userInfo.workspaceName}</p>
              </div>
            )}
          </Link>

          <button
            type="button"
            onClick={handleLogout}
            title="Déconnexion"
            className={`w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 hover:text-rose-700 hover:bg-rose-50 transition-all cursor-pointer`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!isCompact && <span>Déconnexion</span>}
          </button>
        </div>
      </aside>

      {/* Quick Search Modal (Alt+K) */}
      {searchOpen && (
        <div
          onClick={() => setSearchOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-start justify-center pt-20 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="p-3 border-b border-slate-100 flex items-center gap-2">
              <Search className="w-4 h-4 text-slate-400" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSearchOpen(false);
                  if (e.key === 'Enter' && filteredSearch.length > 0) {
                    router.push(filteredSearch[0].href);
                    setSearchOpen(false);
                  }
                }}
                placeholder="Aller à une page..."
                className="flex-1 text-xs text-slate-900 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                Esc
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1">
              {filteredSearch.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setSearchOpen(false)}
                    className="flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-700 hover:bg-violet-50 hover:text-[#7C3AED]"
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
