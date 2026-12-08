'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fredoka, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { Sidebar } from '@/components/Sidebar';
import { ComposerModal } from '@/components/ComposerModal';
import { LegalModal } from '@/components/LegalModals';
import { GlobalAICopilot } from '@/components/GlobalAICopilot';
import { CookieConsentBanner } from '@/components/CookieConsentBanner';
import { RoleGuard } from '@/components/RoleGuard';
import { Post } from '@/lib/types';
import { Menu, Wrench } from 'lucide-react';
import Image from 'next/image';

const fredoka = Fredoka({
  subsets: ['latin'],
  variable: '--font-fredoka',
  display: 'swap',
  weight: ['400', '500', '600', '700'],
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-jakarta',
  display: 'swap',
  weight: ['400', '500', '600', '700', '800'],
});

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [legalModalType, setLegalModalType] = useState<'privacy' | 'terms' | null>(null);
  const [maintenanceBanner, setMaintenanceBanner] = useState(false);
  const pathname = usePathname();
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

  // Client-side authentication guard for protected routes (never kick out on transient 5xx/network errors)
  useEffect(() => {
    if (isSetupOrPublic) return;
    fetch('/api/auth/me', { cache: 'no-store' })
      .then(async (res) => {
        if (res.status === 401) {
          const target = `${window.location.pathname}${window.location.search}`;
          window.location.href = `/login?redirect=${encodeURIComponent(target)}`;
          return null;
        }
        if (!res.ok) return null;
        return res.json();
      })
      .then((data) => {
        if (data && data.authenticated === false) {
          const target = `${window.location.pathname}${window.location.search}`;
          window.location.href = `/login?redirect=${encodeURIComponent(target)}`;
          return;
        }
        if (data?.user?.role === 'super_admin') {
          fetch('/api/maintenance', { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((m) => setMaintenanceBanner(Boolean(m?.enabled)))
            .catch(() => {});
        }
      })
      .catch(() => {
        // network or server offline — keep current page intact
      });
  }, [pathname, isSetupOrPublic]);

  // Register PWA Service Worker & Global Alt+P shortcut
  useEffect(() => {
    if (typeof window !== 'undefined' && 'serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch((err) => {
        console.warn('PWA Service Worker registration skipped:', err);
      });
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      // Alt + P opens Composer Modal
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
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Erreur lors de l’enregistrement de la publication');
      }
      window.dispatchEvent(new Event('posts-updated'));
      return true;
    } catch (err) {
      console.error('Error saving post', err);
      throw err;
    }
  };

  return (
    <html lang="fr" className={`${fredoka.variable} ${plusJakartaSans.variable}`} suppressHydrationWarning>
      <head>
        <title>PulseSocial - Plateforme Intelligente de Community Management &amp; Monétisation</title>
        <meta
          name="description"
          content="PulseSocial : Planificateur multi-réseaux, Boîte de réception unifiée, Assistant IA Gemini 2.0, Pulse Pages et Abonnements Mobile Money."
        />
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover" />
        <meta name="theme-color" content="#F5F3FF" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="apple-mobile-web-app-title" content="PulseSocial" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" href="/icons/icon-192.png" />
      </head>
      <body className={`${plusJakartaSans.className} min-h-screen bg-[#F5F3FF] text-[#1E1B4B] antialiased font-jakarta selection:bg-[#7C3AED] selection:text-white`}>
        {isSetupOrPublic ? (
          <main className="min-h-screen">{children}</main>
        ) : (
          <div className="flex min-h-screen bg-[#F5F3FF]">
            {/* Main Navigation Sidebar with Mobile Drawer support */}
            <Sidebar
              isOpen={mobileMenuOpen}
              onClose={() => setMobileMenuOpen(false)}
              onOpenComposer={() => setComposerOpen(true)}
            />

            {/* Primary Content Container */}
            <div className="flex-1 flex flex-col min-w-0">
              {/* Minimal mobile-only top bar for drawer navigation (no desktop horizontal navbar) */}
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

              {maintenanceBanner && (
                <div className="px-4 py-2 bg-amber-500 text-slate-950 text-xs font-bold flex items-center justify-center gap-2">
                  <Wrench className="w-3.5 h-3.5" />
                  <span>Mode maintenance actif — Seul le Super-Admin a accès au site.</span>
                  <Link href="/settings" className="underline ml-1">
                    Gérer
                  </Link>
                </div>
              )}

              <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 overflow-y-auto">
                <RoleGuard>{children}</RoleGuard>
              </main>

              {/* Discrete Legal & Compliance Footer */}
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

            {/* Global Legal Modal */}
            <LegalModal type={legalModalType} onClose={() => setLegalModalType(null)} />

            {/* Global Multi-Platform Post Composer */}
            <ComposerModal
              isOpen={composerOpen}
              onClose={() => setComposerOpen(false)}
              accounts={[]}
              onSavePost={handleSavePost}
            />

            {/* Global Voice & Multimodal AI Copilot accessible everywhere */}
            <GlobalAICopilot />
          </div>
        )}

        {/* Cookie Consent Banner (ARTCI & RGPD compliance - rendered globally including on /login) */}
        <CookieConsentBanner />
      </body>
    </html>
  );
}
