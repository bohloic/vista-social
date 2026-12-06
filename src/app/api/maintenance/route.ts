import { NextResponse } from 'next/server';
import { getMaintenanceStatus } from '@/lib/maintenance';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const status = await getMaintenanceStatus();
  return NextResponse.json({
    enabled: status.enabled,
    message: status.message,
    estimatedReturn: status.estimatedReturn,
    updatedAt: status.updatedAt || null,
  });
}

