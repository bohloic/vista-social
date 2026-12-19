import React from 'react';
import { headers } from 'next/headers';
import { Fredoka, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import { SaaSAppShell } from '@/components/SaaSAppShell';
import { VAULT_INTERNAL_GATE_HEADER, getVaultRouteSlug } from '@/lib/super-admin/config';
import { verifyInternalGateHeader } from '@/lib/super-admin/vault-auth';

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

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const hdrs = await headers();
  const internalGate = hdrs.get(VAULT_INTERNAL_GATE_HEADER);
  const configuredSlug = getVaultRouteSlug();
  const isIsolatedVaultRequest = verifyInternalGateHeader(internalGate, configuredSlug);

  if (isIsolatedVaultRequest) {
    return (
      <html lang="fr" className={`${fredoka.variable} ${plusJakartaSans.variable}`} suppressHydrationWarning>
        <head>
          <title>Coffre de Supervision — Accès Privé</title>
          <meta name="robots" content="noindex, nofollow, noarchive" />
          <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5, viewport-fit=cover" />
          <meta name="theme-color" content="#070B14" />
        </head>
        <body className={`${plusJakartaSans.className} min-h-screen bg-[#070B14] text-slate-100 antialiased font-jakarta selection:bg-violet-600 selection:text-white`}>
          {children}
        </body>
      </html>
    );
  }

  return (
    <html lang="fr" className={`${fredoka.variable} ${plusJakartaSans.variable}`} suppressHydrationWarning>
      <head>
        <title>PulseSocial - Plateforme Intelligente de Community Management &amp; Monétisation</title>
        <meta name="application-name" content="PulseSocial" />
        <meta property="og:site_name" content="PulseSocial" />
        <meta property="og:title" content="PulseSocial" />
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
        <SaaSAppShell>{children}</SaaSAppShell>
      </body>
    </html>
  );
}
