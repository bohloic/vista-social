import React from 'react';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { VAULT_INTERNAL_GATE_HEADER, getVaultRouteSlug } from '@/lib/super-admin/config';
import { verifyInternalGateHeader } from '@/lib/super-admin/vault-auth';
import { VaultPortalClient } from '@/components/sa-vault/VaultPortalClient';

export const dynamic = 'force-dynamic';

export default async function SuperAdminVaultPage() {
  const hdrs = await headers();
  const internalGate = hdrs.get(VAULT_INTERNAL_GATE_HEADER);
  const configuredSlug = getVaultRouteSlug();

  if (!configuredSlug || !verifyInternalGateHeader(internalGate, configuredSlug)) {
    notFound();
  }

  return <VaultPortalClient vaultSlug={configuredSlug} />;
}
