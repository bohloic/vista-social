import { PAID_PLANS } from '@/lib/plans';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const currency = (searchParams.get('currency') || 'XOF').toUpperCase();

  return Response.json({
    currency,
    supportedCurrencies: ['XOF', 'EUR', 'USD'],
    mobileMoneyProviders: [
      { id: 'orange_money', name: "Orange Money Côte d'Ivoire", logo: '🟠', country: 'CI' },
      { id: 'mtn_momo', name: 'MTN Mobile Money', logo: '🟡', country: 'CI' },
      { id: 'wave', name: 'Wave Mobile Money', logo: '🌊', country: 'CI' },
      { id: 'moov', name: 'Moov Money', logo: '🔵', country: 'CI' },
      { id: 'card', name: 'Carte Bancaire (Visa / Mastercard)', logo: '💳', country: 'ALL' },
    ],
    plans: PAID_PLANS,
  });
}
