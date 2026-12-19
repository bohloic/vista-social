'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Sidebar } from '@/components/Sidebar';
import { ComposerModal } from '@/components/ComposerModal';
import { LegalModal } from '@/components/LegalModals';
import { GlobalAICopilot } from '@/components/GlobalAICopilot';
import { CookieConsentBanner } from '@/components/CookieConsentBanner';
import { RoleGuard } from '@/components/RoleGuard';
import { Post } from '@/lib/types';
import { Menu, ShieldAlert, LogOut } from 'lucide-react';
import Image from 'next/image';

export function SaaSAppShell({ children }: { children: React.ReactNode }) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [legalModalType, setLegalModalType] = useState<'privacy' | 'terms' | null>(null);
  const [suspendedInfo, setSuspendedInfo] = useState<{ suspended: boolean; reason?: string }>({
    suspended: false,
  });
  const pathname = usePathname();

  const lastActivityRef = useRef<number>(Date.now());
  const lastCheckRef = useRef<number>(0);
  const idleTimeoutMsRef = useRef<number>(2 * 60 * 60 * 1000);
  const loggingOutRef = useRef<boolean>(false);

  const isSetupOrPublic =
    pathname?.startsWith('/setup') ||
    pathname?.startsWith('/maintenance') ||
    pathname?.startsWith('/p/') ||
    pathname?.startsWith('/login') ||
    pathname?.startsWith('/verify-email') ||
    pathname?.startsWith('/mentions-legales') ||
    pathname?.startsWith('/cgu') ||
    pathname?.startsWith('/confidentialite') ||
    pathname?.startsWith('/oauth-popup');

  const forceClientLogout = useCallback((reason: string) => {
    if (loggingOutRef.current || typeof window === 'undefined') return;
    loggingOutRef.current = true;
    try {
      localStorage.removeItem('pulsesocial_user');
      localStorage.removeItem('pulsesocial_active_workspace');
      document.cookie.split(';').forEach((c) => {
        const name = c.split('=')[0]?.trim();
        if (
          name &&
          name !== 'pulsesocial_sa_vault' &&
          (name.startsWith('pulsesocial_') || name.startsWith('sb-')) &&
          !name.includes('code-verifier')
        ) {
          document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;max-age=0;path=/;SameSite=Lax`;
        }
      });
    } catch {
      // ignore storage errors
    }
    const target = `${window.location.pathname}${window.location.search}`;
    const safeReason = encodeURIComponent(reason || 'session_expired');
    window.location.replace(`/login?reason=${safeReason}&redirect=${encodeURIComponent(target)}`);
  }, []);

  const verifySessionNow = useCallback(async (force = false) => {
    if (isSetupOrPublic || loggingOutRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckRef.current < 15_000) return;
    lastCheckRef.current = now;

    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (res.status === 401 || (data && data.authenticated === false)) {
        forceClientLogout(data?.reason || 'session_expired');
        return;
      }
      if (!res.ok || !data) return;

      if (data.session?.idleTimeoutSeconds) {
        const parsedIdleMs = Number(data.session.idleTimeoutSeconds) * 1000;
        if (Number.isFinite(parsedIdleMs) && parsedIdleMs >= 60_000) {
          idleTimeoutMsRef.current = parsedIdleMs;
        }
      }

      if (data.user) {
        try {
          localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
          if (data.user.workspaceId) {
            localStorage.setItem(
              'pulsesocial_active_workspace',
              JSON.stringify({
                id: data.user.workspaceId,
                name: data.user.workspace?.name || data.user.workspaceName || 'PulseSocial Workspace',
              })
            );
          } else {
            localStorage.removeItem('pulsesocial_active_workspace');
          }
        } catch {
          // ignore
        }
      }

      if (data?.user?.workspaceSuspended) {
        setSuspendedInfo({
          suspended: true,
          reason: data.user.suspendedReason || '',
        });
      } else {
        setSuspendedInfo({ suspended: false });
      }
    } catch {
      // network or server offline — keep current page intact
    }
  }, [isSetupOrPublic, forceClientLogout]);

  useEffect(() => {
    if (isSetupOrPublic) return;
    void verifySessionNow(true);
  }, [pathname, isSetupOrPublic, verifySessionNow]);

  useEffect(() => {
    if (isSetupOrPublic) return;

    let lastActivityWrite = 0;
    const markActivity = () => {
      const now = Date.now();
      if (now - lastActivityWrite >= 5_000) {
        lastActivityWrite = now;
        lastActivityRef.current = now;
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastActivityRef.current > idleTimeoutMsRef.current) {
          fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
            forceClientLogout('session_idle');
          });
          return;
        }
        void verifySessionNow(false);
      }
    };

    const handleFocus = () => {
      void verifySessionNow(false);
    };

    const events = ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'] as const;
    for (const evt of events) {
      window.addEventListener(evt, markActivity, { passive: true });
    }
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    // Periodic server session check every 2 minutes
    const serverCheckInterval = window.setInterval(() => {
      void verifySessionNow(true);
    }, 120_000);

    // Client idle timeout check every 30 seconds
    const idleCheckInterval = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current > idleTimeoutMsRef.current) {
        fetch('/api/auth/logout', { method: 'POST' }).finally(() => {
          forceClientLogout('session_idle');
        });
      }
    }, 30_000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, markActivity);
      }
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      window.clearInterval(serverCheckInterval);
      window.clearInterval(idleCheckInterval);
    };
  }, [isSetupOrPublic, verifySessionNow, forceClientLogout]);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('PWA Service Worker registration skipped:', err);
      });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setComposerOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleSavePost = async (newPost: Omit<Post, 'id' | 'created_at'>) => {
    try {
      const res = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPost),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de l’enregistrement de la publication');
      }
      window.dispatchEvent(new Event('posts-updated'));
      return data;
    } catch (err) {
      console.error('Error saving post', err);
      throw err;
    }
  };

  const handleLogoutSuspended = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login';
    }
  };

  if (!isSetupOrPublic && suspendedInfo.suspended) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F5F3FF]">
        <div className="max-w-md w-full bg-white rounded-3xl border border-rose-200 shadow-xl p-8 text-center space-y-5">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-50 border border-rose-200 flex items-center justify-center text-rose-600">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-black font-fredoka text-[#1E1B4B]">
              Espace de travail suspendu
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              L’accès à votre espace PulseSocial a été temporairement suspendu par l’administrateur de la plateforme.
            </p>
            {suspendedInfo.reason && (
              <div className="mt-3 p-3 rounded-xl bg-rose-50/70 border border-rose-100 text-xs font-medium text-rose-800">
                Motif : {suspendedInfo.reason}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleLogoutSuspended}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-[#1E1B4B] hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Se déconnecter</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {isSetupOrPublic ? (
        <main className="min-h-screen">{children}</main>
      ) : (
        <div className="flex min-h-screen bg-[#F5F3FF]">
          <Sidebar
            isOpen={mobileMenuOpen}
            onClose={() => setMobileMenuOpen(false)}
            onOpenComposer={() => setComposerOpen(true)}
          />

          <div className="flex-1 flex flex-col min-w-0">
            <div className="lg:hidden h-14 px-4 border-b border-violet-100 bg-white flex items-center justify-between sticky top-0 z-30">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-slate-600 hover:bg-violet-50 cursor-pointer"
                aria-label="Ouvrir le menu de navigation"
              >
                <Menu className="w-5 h-5" />
              </button>
              <Link href="/" className="flex items-center gap-2">
                <Image src="/logo.svg" alt="PulseSocial" width={28} height={28} />
                <span className="font-fredoka font-semibold text-base text-[#1E1B4B]">
                  Pulse<span className="text-[#7C3AED]">Social</span>
                </span>
              </Link>
              <div className="w-11" />
            </div>

            <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 overflow-y-auto">
              <RoleGuard>{children}</RoleGuard>
            </main>

            <footer className="px-6 pr-24 sm:pr-56 pb-20 sm:pb-3 py-3 border-t border-slate-200/80 bg-white/95 text-[11px] text-slate-500 flex flex-col sm:flex-row items-center justify-between gap-2">
              <span>© 2026 PulseSocial</span>
              <div className="flex items-center gap-4 flex-wrap">
                <Link href="/mentions-legales" className="hover:text-violet-700 font-medium">
                  Mentions légales
                </Link>
                <Link href="/confidentialite" className="hover:text-violet-700 font-medium">
                  Confidentialité
                </Link>
                <Link href="/cgu" className="hover:text-violet-700 font-medium">
                  CGU
                </Link>
              </div>
            </footer>
          </div>

          <LegalModal type={legalModalType} onClose={() => setLegalModalType(null)} />

          <ComposerModal
            isOpen={composerOpen}
            onClose={() => setComposerOpen(false)}
            accounts={[]}
            onSavePost={handleSavePost}
          />

          <GlobalAICopilot />
        </div>
      )}

      <CookieConsentBanner />
    </>
  );
}
