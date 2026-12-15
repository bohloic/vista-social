import React from 'react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { VAULT_INTERNAL_GATE_HEADER, getVaultRouteSlug } from '@/lib/super-admin/config';
import { verifyInternalGateHeader } from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Coffre de Supervision — Accès Privé',
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default async function SuperAdminVaultLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const hdrs = await headers();
  const internalGate = hdrs.get(VAULT_INTERNAL_GATE_HEADER);
  const configuredSlug = getVaultRouteSlug();

  if (!verifyInternalGateHeader(internalGate, configuredSlug)) {
    notFound();
  }

  return <>{children}</>;
}
