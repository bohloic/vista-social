'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Wrench, RefreshCw, Clock, ShieldCheck } from 'lucide-react';

export default function MaintenancePage() {
  const [message, setMessage] = useState(
    'PulseSocial est actuellement en maintenance planifiée. Nos équipes rétablissent le service très rapidement.'
  );
  const [estimatedReturn, setEstimatedReturn] = useState('');
  const [checking, setChecking] = useState(false);

  const checkStatus = async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/maintenance', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data?.enabled === false) {
          window.location.href = '/';
          return;
        }
        if (data?.message) setMessage(data.message);
        if (data?.estimatedReturn) setEstimatedReturn(data.estimatedReturn);
      }
    } catch {
      // keep fallback message
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    checkStatus();
  }, []);

  return (
    <div className="min-h-screen bg-[#F5F3FF] flex items-center justify-center p-6 text-[#1E1B4B] font-jakarta">
      <div className="w-full max-w-lg bg-white border border-violet-100 rounded-3xl shadow-xl p-8 text-center space-y-6">
        <div className="flex justify-center">
          <div className="w-16 h-16 rounded-2xl bg-violet-50 border border-violet-200 flex items-center justify-center shadow-sm">
            <Image src="/logo.svg" alt="PulseSocial" width={40} height={40} />
          </div>
        </div>

        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-xs font-bold">
          <Wrench className="w-3.5 h-3.5" />
          <span>Maintenance en cours</span>
        </div>

        <div className="space-y-2">
          <h1 className="text-2xl font-black font-fredoka text-[#1E1B4B]">
            Nous améliorons PulseSocial
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
        </div>

        {estimatedReturn && (
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-2xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700">
            <Clock className="w-4 h-4 text-violet-600" />
            <span>Retour estimé : {estimatedReturn}</span>
          </div>
        )}

        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          <button
            type="button"
            onClick={checkStatus}
            disabled={checking}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${checking ? 'animate-spin' : ''}`} />
            <span>{checking ? 'Vérification...' : 'Réessayer maintenant'}</span>
          </button>

          <Link
            href="/login"
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-violet-600" />
            <span>Accès Super-Admin</span>
          </Link>
        </div>
      </div>
    </div>
  );
}

