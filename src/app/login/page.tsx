'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Lock,
  Mail,
  Zap,
  ArrowRight,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Eye,
  EyeOff,
  CheckCircle2,
  KeyRound,
  UserPlus,
  LogIn,
  User,
  Building2,
} from 'lucide-react';
import { LegalModal } from '@/components/LegalModals';
import { ClayPadlockIcon, ClayPottedPlantIcon } from '@/components/Clay3DIcons';
import { collectClientDeviceSignals } from '@/lib/client-device';
import {
  ACQUISITION_SOURCE_OPTIONS,
  AcquisitionSource,
  BUSINESS_TYPE_OPTIONS,
  BusinessType,
} from '@/lib/onboarding';

export default function LoginPage() {
  const router = useRouter();
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [fullName, setFullName] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [businessType, setBusinessType] = useState<BusinessType | ''>('');
  const [acquisitionSource, setAcquisitionSource] = useState<AcquisitionSource | ''>('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  // App initialization check
  const [isAppInitialized, setIsAppInitialized] = useState<boolean | null>(null);

  // Forgot password state
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [resetChallengeToken, setResetChallengeToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetStep, setResetStep] = useState<'request' | 'verify' | 'confirm'>('request');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetSuccess, setResetSuccess] = useState<string | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  // Legal modal state
  const [legalModalType, setLegalModalType] = useState<'privacy' | 'terms' | null>(null);
  const [oauthLoading, setOauthLoading] = useState<'google' | 'facebook' | null>(null);
  const [redirectPath, setRedirectPath] = useState<string>('/');

  // Restore email from sessionStorage, read OAuth query errors, and check setup status on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedEmail = sessionStorage.getItem('pulsesocial_login_email');
      if (savedEmail) {
        setEmail(savedEmail);
        setResetEmail(savedEmail);
      }

      const sp = new URLSearchParams(window.location.search);
      const nextParam = sp.get('redirect');
      let targetRedirect = '/';
      if (nextParam && nextParam.startsWith('/') && !nextParam.startsWith('//')) {
        targetRedirect = nextParam;
        setRedirectPath(nextParam);
      }

      const rawHash = window.location.hash ? window.location.hash.slice(1) : '';
      const hashParams = new URLSearchParams(rawHash);
      const hashAccessToken = hashParams.get('access_token');
      const hashType = hashParams.get('type');
      const hashError = hashParams.get('error_description') || hashParams.get('error');
      const isResetLink = sp.get('reset') === '1';

      if (hashType === 'recovery') {
        setForgotPasswordOpen(true);
        setResetStep('request');
        setResetCode('');
        setResetChallengeToken('');
        setNewPassword('');
        setConfirmNewPassword('');
        setResetError(null);
        setResetSuccess(
          'Pour votre sécurité, saisissez votre adresse e-mail afin de recevoir un code de vérification à 6 chiffres.'
        );
        window.history.replaceState({}, '', '/login');
      } else if (isResetLink) {
        const emailFromLink = sp.get('email') || savedEmail || '';
        const rtFromLink = sp.get('rt') || '';
        setForgotPasswordOpen(true);
        setResetEmail(emailFromLink);
        setResetChallengeToken(rtFromLink);
        setResetCode('');
        setNewPassword('');
        setConfirmNewPassword('');
        setResetError(null);
        setResetStep(emailFromLink ? 'verify' : 'request');
        setResetSuccess(
          emailFromLink
            ? 'Saisissez le code à 6 chiffres reçu dans votre e-mail pour vérifier votre identité.'
            : 'Renseignez votre adresse e-mail pour recevoir votre code à 6 chiffres.'
        );
        window.history.replaceState({}, '', '/login');
      }

      if (hashAccessToken && hashType !== 'recovery') {
        setOauthLoading('google');
        fetch('/api/auth/callback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accessToken: hashAccessToken }),
        })
          .then(async (res) => ({ ok: res.ok, data: await res.json().catch(() => ({})) }))
          .then(({ ok, data }) => {
            window.history.replaceState({}, '', '/login');
            if (ok && data?.success && data?.user) {
              localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
              if (data.user.workspaceName || data.user.workspaceId) {
                localStorage.setItem(
                  'pulsesocial_active_workspace',
                  JSON.stringify({
                    id: data.user.workspaceId || 'ws-default',
                    name: data.user.workspaceName || 'PulseSocial Workspace',
                  })
                );
              }
              window.location.href = targetRedirect;
              return;
            }
            setOauthLoading(null);
            setGeneralError(data?.error || 'Impossible de finaliser la connexion OAuth.');
          })
          .catch(() => {
            window.history.replaceState({}, '', '/login');
            setOauthLoading(null);
            setGeneralError('Erreur réseau lors de la validation OAuth.');
          });
      } else if (hashError) {
        setGeneralError(`Erreur OAuth : ${hashError}`);
        window.history.replaceState({}, '', '/login');
      }

      const reasonParam = sp.get('reason');
      if (reasonParam) {
        const reasonMessages: Record<string, string> = {
          session_expired:
            'Votre session a expiré par mesure de sécurité. Veuillez vous reconnecter.',
          session_idle:
            'Vous avez été déconnecté automatiquement après une période d’inactivité.',
          session_legacy:
            'Notre politique de sécurité a été renforcée. Veuillez vous reconnecter pour ouvrir une nouvelle session sécurisée.',
          account_deleted:
            'Ce compte a été supprimé ou désactivé par un administrateur.',
          session_revoked:
            'Votre session a été révoquée suite à une mise à jour de vos privilèges ou de votre espace. Veuillez vous reconnecter.',
        };
        setGeneralError(
          reasonMessages[reasonParam] ||
            'Votre session n’est plus valide. Veuillez vous reconnecter.'
        );
        localStorage.removeItem('pulsesocial_user');
        localStorage.removeItem('pulsesocial_active_workspace');
      }

      const errParam = sp.get('error');
      const provParam = (sp.get('provider') || 'OAuth').toUpperCase();
      if (errParam) {
        const errorMessages: Record<string, string> = {
          provider_not_configured: `La connexion ${provParam} n'est pas encore activée dans Supabase → Authentication → Providers.`,
          auth_cancelled: `Authentification ${provParam} annulée.`,
          oauth_exchange_failed: `Impossible de valider le code d'autorisation ${provParam}. Vérifiez les Redirect URLs Supabase.`,
          oauth_init_failed: `Impossible de démarrer la connexion ${provParam}.`,
          oauth_failed: `Échec de l'authentification ${provParam}. Veuillez réessayer.`,
          unsupported_provider: `Fournisseur OAuth non supporté.`,
          database_unavailable: `Service d'authentification temporairement indisponible.`,
        };
        setGeneralError(errorMessages[errParam] || `Erreur ${provParam} : ${errParam}`);
        window.history.replaceState({}, '', '/login');
      }

      // Purge any stale unauthenticated state in localStorage & client cookies (preserve active PKCE verifiers)
      if (!hashAccessToken || hashType === 'recovery') {
        fetch('/api/auth/me', { cache: 'no-store' })
          .then((res) => (res.ok ? res.json() : { authenticated: false }))
          .then((data) => {
            if (!data?.authenticated) {
              localStorage.removeItem('pulsesocial_user');
              localStorage.removeItem('pulsesocial_active_workspace');
              document.cookie.split(';').forEach((c) => {
                const name = c.split('=')[0]?.trim();
                if (
                  name &&
                  (name.startsWith('pulsesocial_') || name.startsWith('sb-')) &&
                  !name.includes('code-verifier') &&
                  name !== 'pulsesocial_oauth_state'
                ) {
                  document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;max-age=0;path=/;SameSite=Lax`;
                }
              });
            }
          })
          .catch(() => {});
      }

      const handleOAuthMessage = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        if (event.data?.type === 'GOOGLE_AUTH_SUCCESS') {
          if (event.data.user) {
            localStorage.setItem('pulsesocial_user', JSON.stringify(event.data.user));
            if (event.data.user.workspaceName) {
              localStorage.setItem(
                'pulsesocial_active_workspace',
                JSON.stringify({
                  id: event.data.user.workspaceId || 'ws-default',
                  name: event.data.user.workspaceName,
                })
              );
            }
          }
          setOauthLoading(null);
          router.push(redirectPath);
          router.refresh();
        }
      };

      window.addEventListener('message', handleOAuthMessage);
      return () => window.removeEventListener('message', handleOAuthMessage);
    }
  }, [router, redirectPath]);

  useEffect(() => {
    const checkInit = async () => {
      try {
        const res = await fetch('/api/setup');
        if (res.ok) {
          const data = await res.json();
          setIsAppInitialized(Boolean(data.initialized));
        }
      } catch {
        setIsAppInitialized(true);
      }
    };
    checkInit();
  }, []);

  const handleOAuthSignIn = async (provider: 'google' | 'facebook') => {
    setGeneralError(null);
    setOauthLoading(provider);
    try {
      const res = await fetch('/api/auth/oauth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider,
          next: redirectPath || '/',
          popup: false,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.url) {
        setGeneralError(
          data?.error || `Impossible de lancer l’authentification ${provider.toUpperCase()}.`
        );
        setOauthLoading(null);
        return;
      }

      // Direct same-tab PKCE redirect so /api/auth/callback persists profile + cookie and lands on dashboard
      window.location.href = data.url;
    } catch {
      setGeneralError(`Erreur réseau lors de l’initialisation ${provider.toUpperCase()} Sign-In.`);
      setOauthLoading(null);
    }
  };

  const handleEmailChange = (val: string) => {
    setEmail(val);
    if (emailError) {
      if (!val.trim()) {
        setEmailError('L’adresse email est requise.');
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.trim())) {
        setEmailError('Format d’email invalide.');
      } else {
        setEmailError(null);
      }
    }
  };

  const handlePasswordChange = (val: string) => {
    setPassword(val);
    if (passwordError) {
      if (!val) {
        setPasswordError('Le mot de passe est requis.');
      } else if (val.length < 6) {
        setPasswordError('Le mot de passe doit comporter au moins 6 caractères.');
      } else {
        setPasswordError(null);
      }
    }
  };

  const validateForm = () => {
    let isValid = true;
    if (authMode === 'register') {
      if (firstName.trim().length < 2) {
        setGeneralError('Veuillez renseigner votre prénom (2 caractères min.).');
        return false;
      }
      if (lastName.trim().length < 2) {
        setGeneralError('Veuillez renseigner votre nom (2 caractères min.).');
        return false;
      }
      if (workspaceName.trim().length < 2) {
        setGeneralError("Veuillez nommer votre espace de travail ou entreprise.");
        return false;
      }
    }

    if (!email.trim()) {
      setEmailError('L’adresse email est requise.');
      isValid = false;
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setEmailError('Format d’email invalide.');
      isValid = false;
    } else {
      setEmailError(null);
    }

    if (!password) {
      setPasswordError('Le mot de passe est requis.');
      isValid = false;
    } else if (password.length < 6) {
      setPasswordError('Le mot de passe doit comporter au moins 6 caractères.');
      isValid = false;
    } else {
      setPasswordError(null);
    }

    return isValid;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);

    if (!validateForm()) return;
    setLoading(true);

    try {
      const deviceSignals = collectClientDeviceSignals();
      const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const combinedName = [firstName.trim(), lastName.trim()].filter(Boolean).join(' ') || fullName.trim();
      const payload = authMode === 'register'
        ? {
            email: email.trim(),
            password,
            fullName: combinedName || undefined,
            firstName: firstName.trim() || undefined,
            lastName: lastName.trim() || undefined,
            workspaceName: workspaceName.trim() || undefined,
            ...(businessType ? { businessType } : {}),
            ...(acquisitionSource ? { acquisitionSource } : {}),
            deviceSignals,
          }
        : { email: email.trim(), password, deviceSignals };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setGeneralError(data.error || 'Identifiants invalides ou compte introuvable.');
        return;
      }

      if (data.requiresEmailVerification) {
        if (typeof window !== 'undefined') {
          sessionStorage.setItem('pulsesocial_login_email', email.trim());
          localStorage.removeItem('pulsesocial_user');
          localStorage.removeItem('pulsesocial_active_workspace');
        }
        const targetEmail = encodeURIComponent(String(data.email || email.trim()));
        const targetMode = encodeURIComponent(authMode);
        const targetNext = encodeURIComponent(redirectPath || '/');
        router.push(`/verify-email?email=${targetEmail}&mode=${targetMode}&redirect=${targetNext}&sent=1`);
        return;
      }

      if (typeof window !== 'undefined' && data.user) {
        localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
        if (data.user.workspaceName) {
          localStorage.setItem(
            'pulsesocial_active_workspace',
            JSON.stringify({
              id: data.user.workspaceId || 'ws-default',
              name: data.user.workspaceName,
            })
          );
        }
      }

      // Check if user has an active MFA factor requiring AAL2 verification
      try {
        const mfaRes = await fetch('/api/auth/mfa', { cache: 'no-store' });
        if (mfaRes.ok) {
          const mfaData = await mfaRes.json();
          if (mfaData.currentLevel === 'aal1' && mfaData.nextLevel === 'aal2') {
            router.push('/login/mfa');
            return;
          }
        }
      } catch {
        // continue to dashboard
      }

      router.push('/');
      router.refresh();
    } catch {
      setGeneralError('Erreur de communication avec le serveur. Veuillez vérifier votre connexion.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetError(null);
    setResetSuccess(null);

    if (!resetEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resetEmail.trim())) {
      setResetError('Veuillez renseigner une adresse e-mail valide.');
      return;
    }

    setResetLoading(true);

    try {
      if (resetStep === 'request') {
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'request', email: resetEmail.trim() }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setResetError(data.error || 'Impossible de réinitialiser le mot de passe.');
          return;
        }
        setResetCode('');
        setResetChallengeToken('');
        setNewPassword('');
        setConfirmNewPassword('');
        setResetSuccess(
          data.message || 'Code à 6 chiffres envoyé. Saisissez-le ci-dessous pour vérifier votre identité.'
        );
        setResetStep('verify');
      } else if (resetStep === 'verify') {
        const cleanCode = resetCode.trim().replace(/\s+/g, '');
        if (!/^\d{6}$/.test(cleanCode)) {
          setResetError('Veuillez saisir le code à 6 chiffres reçu par e-mail.');
          return;
        }
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'verify',
            email: resetEmail.trim(),
            token: cleanCode,
            ...(resetChallengeToken ? { challengeToken: resetChallengeToken } : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success || !data.verified) {
          setResetError(data.error || 'Code de vérification invalide ou expiré.');
          return;
        }
        setResetCode(cleanCode);
        setResetSuccess(
          data.message || 'Code vérifié avec succès ! Choisissez maintenant votre nouveau mot de passe.'
        );
        setResetStep('confirm');
      } else {
        const cleanCode = resetCode.trim().replace(/\s+/g, '');
        if (!/^\d{6}$/.test(cleanCode)) {
          setResetError('Veuillez d’abord valider le code de vérification à 6 chiffres.');
          setResetStep('verify');
          return;
        }
        if (!newPassword || newPassword.length < 8) {
          setResetError('Le nouveau mot de passe doit comporter au moins 8 caractères.');
          return;
        }
        if (newPassword !== confirmNewPassword) {
          setResetError('Les deux mots de passe ne correspondent pas.');
          return;
        }
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'confirm',
            email: resetEmail.trim(),
            token: cleanCode,
            newPassword,
            ...(resetChallengeToken ? { challengeToken: resetChallengeToken } : {}),
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          setResetError(data.error || 'Erreur lors de la mise à jour du mot de passe.');
          return;
        }
        setEmail(resetEmail.trim());
        setResetSuccess('Mot de passe mis à jour avec succès ! Vous pouvez vous connecter.');
        setTimeout(() => {
          setForgotPasswordOpen(false);
          setResetStep('request');
          setResetCode('');
          setResetChallengeToken('');
          setNewPassword('');
          setConfirmNewPassword('');
        }, 1500);
      }
    } catch {
      setResetError('Erreur réseau lors de la demande de réinitialisation.');
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-gradient-to-b from-[#e3dcfa] via-[#fceae8] to-[#dfd6f7] text-slate-800 flex flex-col justify-center items-center p-4 sm:p-6 relative overflow-hidden">
      {/* Background Floating Clay Accents & Soft Lighting */}
      <div className="absolute top-1/4 left-1/3 -translate-x-1/2 -translate-y-1/2 w-96 h-96 rounded-full bg-violet-400/20 blur-[130px] pointer-events-none" />
      <div className="absolute bottom-1/4 right-1/3 translate-x-1/2 translate-y-1/2 w-96 h-96 rounded-full bg-pink-400/20 blur-[130px] pointer-events-none" />

      {/* Main Container with 3D Mascot & Card */}
      <div className="w-full max-w-sm sm:max-w-md relative z-10 flex flex-col items-center">
        {/* 100% French 3D Clay Security Header (Zero English Text Image) */}
        <div className="relative -mb-8 z-20 w-56 sm:w-64 h-32 sm:h-36 flex flex-col items-center justify-center">
          <div className="w-20 h-20 rounded-3xl bg-gradient-to-br from-[#7C3AED] via-[#6D28D9] to-[#1E1B4B] shadow-2xl border-4 border-white flex items-center justify-center relative">
            <img
              src="/logo.svg"
              alt="Logo PulseSocial PRO"
              className="w-12 h-12 object-contain drop-shadow-md"
            />
            <span className="absolute -bottom-2 px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-[9px] font-black uppercase tracking-wider shadow-sm border border-white">
              Sécurisé 2FA
            </span>
          </div>
          {/* Floating 3D Icons around emblem */}
          <div className="absolute -left-2 top-4 w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#c4b5fd] to-[#fbcfe8] shadow-md flex items-center justify-center text-white animate-bounce duration-1000">
            <User className="w-5 h-5 text-white" />
          </div>
          <div className="absolute -right-2 top-5 animate-pulse">
            <ClayPadlockIcon className="w-11 h-11 drop-shadow-md" />
          </div>
        </div>

        {/* 3D Claymorphic Login Card */}
        <div className="w-full bg-white/95 backdrop-blur-md rounded-[36px] p-7 sm:p-9 shadow-[0_25px_70px_-15px_rgba(130,100,180,0.22)] border border-white space-y-5 relative">
          {/* Decorative side potted plants on desktop */}
          <div className="hidden lg:block absolute -left-16 bottom-2 pointer-events-none">
            <ClayPottedPlantIcon className="w-14 h-14 drop-shadow-md" />
          </div>
          <div className="hidden lg:block absolute -right-16 bottom-2 pointer-events-none">
            <ClayPottedPlantIcon className="w-14 h-14 drop-shadow-md" />
          </div>

          {/* Card Header */}
          <div className="text-center pt-3 space-y-1">
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              {authMode === 'login' ? 'Bon retour parmi nous !' : 'Créer un Compte'}
            </h1>
            <p className="text-xs text-slate-500 font-medium">
              {authMode === 'login' ? 'Connectez-vous à votre espace' : 'Rejoignez PulseSocial dès aujourd’hui'}
            </p>
          </div>

          {/* Mode Switcher Tabs */}
          <div className="flex bg-slate-100/90 p-1 rounded-full border border-slate-200/80 shadow-inner">
            <button
              type="button"
              onClick={() => {
                setAuthMode('login');
                setGeneralError(null);
              }}
              className={`flex-1 py-1.5 text-xs font-bold rounded-full transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                authMode === 'login'
                  ? 'clay-btn-gradient text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Se connecter</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode('register');
                setGeneralError(null);
              }}
              className={`flex-1 py-1.5 text-xs font-bold rounded-full transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                authMode === 'register'
                  ? 'clay-btn-gradient text-white shadow-sm'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>S&apos;inscrire</span>
            </button>
          </div>

          {authMode === 'register' && (
            <div className="p-3 rounded-2xl bg-violet-50 border border-violet-200 text-violet-900 text-[11px] flex items-start gap-2 leading-snug">
              <CheckCircle2 className="w-4 h-4 text-[#7C3AED] shrink-0 mt-0.5" />
              <span>
                <strong>Essai Pro 7 jours offert</strong> (sans carte bancaire) pour tester IA, Inbox &amp; Studio, puis retour automatique au <strong>Plan Gratuit</strong> sans engagement.
              </span>
            </div>
          )}

          {generalError && (
            <div
              className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2"
              role="alert"
              aria-live="polite"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
              <span>{generalError}</span>
            </div>
          )}

          {/* Authentication Form */}
          <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
            {/* Buffer-style Registration Onboarding Fields */}
            {authMode === 'register' && (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="relative">
                    <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      id="register-first-name"
                      type="text"
                      autoComplete="given-name"
                      placeholder="Prénom *"
                      value={firstName}
                      onChange={(e) => {
                        setFirstName(e.target.value);
                        setFullName(`${e.target.value} ${lastName}`.trim());
                      }}
                      className="w-full pl-10 pr-3 py-2.5 text-xs rounded-full bg-[#f8fafc] border border-slate-200/90 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#a855f7] focus:bg-white transition-all shadow-inner"
                    />
                  </div>
                  <div className="relative">
                    <input
                      id="register-last-name"
                      type="text"
                      autoComplete="family-name"
                      placeholder="Nom *"
                      value={lastName}
                      onChange={(e) => {
                        setLastName(e.target.value);
                        setFullName(`${firstName} ${e.target.value}`.trim());
                      }}
                      className="w-full px-4 py-2.5 text-xs rounded-full bg-[#f8fafc] border border-slate-200/90 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#a855f7] focus:bg-white transition-all shadow-inner"
                    />
                  </div>
                </div>

                <div className="relative">
                  <Building2 className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    id="register-workspace-name"
                    type="text"
                    placeholder="Nom de votre espace / entreprise *"
                    value={workspaceName}
                    onChange={(e) => setWorkspaceName(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 text-xs rounded-full bg-[#f8fafc] border border-slate-200/90 text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#a855f7] focus:bg-white transition-all shadow-inner"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <select
                    id="register-business-type"
                    aria-label="Votre profil"
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value as BusinessType | '')}
                    className="w-full px-3.5 py-2.5 text-xs rounded-full bg-[#f8fafc] border border-slate-200/90 text-slate-700 focus:outline-none focus:border-[#a855f7] focus:bg-white transition-all shadow-inner"
                  >
                    <option value="">Votre profil...</option>
                    {BUSINESS_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <select
                    id="register-acquisition-source"
                    aria-label="Où avez-vous connu PulseSocial ?"
                    value={acquisitionSource}
                    onChange={(e) => setAcquisitionSource(e.target.value as AcquisitionSource | '')}
                    className="w-full px-3.5 py-2.5 text-xs rounded-full bg-[#f8fafc] border border-slate-200/90 text-slate-700 focus:outline-none focus:border-[#a855f7] focus:bg-white transition-all shadow-inner"
                  >
                    <option value="">Découvert via...</option>
                    {ACQUISITION_SOURCE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {/* Email Field */}
            <div>
              <div className="relative">
                <Mail className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="Email ou nom d'utilisateur"
                  value={email}
                  onChange={(e) => handleEmailChange(e.target.value)}
                  className={`w-full pl-11 pr-4 py-3 text-xs rounded-full bg-[#f8fafc] text-slate-800 placeholder-slate-400 focus:outline-none transition-all shadow-inner ${
                    emailError
                      ? 'border border-rose-400 ring-1 ring-rose-400/30'
                      : 'border border-slate-200/90 focus:border-[#a855f7] focus:bg-white'
                  }`}
                />
              </div>
              {emailError && (
                <p className="text-[11px] text-rose-500 font-medium mt-1 pl-4" aria-live="polite">
                  {emailError}
                </p>
              )}
            </div>

            {/* Password Field */}
            <div>
              <div className="relative">
                <Lock className="w-4 h-4 absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                  placeholder="Mot de passe"
                  value={password}
                  onChange={(e) => handlePasswordChange(e.target.value)}
                  className={`w-full pl-11 pr-11 py-3 text-xs rounded-full bg-[#f8fafc] text-slate-800 placeholder-slate-400 focus:outline-none transition-all shadow-inner ${
                    passwordError
                      ? 'border border-rose-400 ring-1 ring-rose-400/30'
                      : 'border border-slate-200/90 focus:border-[#a855f7] focus:bg-white'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {passwordError && (
                <p className="text-[11px] text-rose-500 font-medium mt-1 pl-4" aria-live="polite">
                  {passwordError}
                </p>
              )}
            </div>

            {/* Forgot password link */}
            {authMode === 'login' && (
              <div className="flex justify-end pr-2">
                <button
                  type="button"
                  onClick={() => {
                    setForgotPasswordOpen(true);
                    setResetEmail(email);
                    setResetCode('');
                    setResetChallengeToken('');
                    setNewPassword('');
                    setConfirmNewPassword('');
                    setResetStep('request');
                    setResetError(null);
                    setResetSuccess(null);
                  }}
                  className="text-[11px] font-semibold text-[#8b5cf6] hover:text-[#7c3aed] transition-colors cursor-pointer"
                >
                  Mot de passe oublié ?
                </button>
              </div>
            )}

            {/* Gradient Claymorphism Submit Button */}
            <button
              type="submit"
              disabled={loading}
              className="clay-btn-gradient w-full py-3.5 px-6 rounded-full text-white font-bold text-xs shadow-lg shadow-purple-500/25 flex items-center justify-center gap-2 hover:opacity-95 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
            >
              {loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Validation en cours...</span>
                </>
              ) : (
                <>
                  <span>{authMode === 'login' ? 'Se connecter' : 'S’inscrire maintenant'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
            <p className="text-[11px] text-slate-500 text-center leading-snug">
              Un code de confirmation à 6 chiffres sera envoyé à votre e-mail (accès direct uniquement via Google ou Facebook).
            </p>
          </form>

          {/* Social Logins Divider (Image 2 style) */}
          <div className="space-y-3 pt-1">
            <div className="relative flex items-center justify-center">
              <div className="flex-grow border-t border-slate-200" />
              <span className="flex-shrink mx-3 text-[11px] font-medium text-slate-400">
                ou continuer en 1 clic avec
              </span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            {/* 2 Circular Elevated 3D Buttons (Google, Facebook) */}
            <div className="flex items-center justify-center gap-4 pt-1">
              {/* Google Button */}
              <button
                type="button"
                onClick={() => handleOAuthSignIn('google')}
                disabled={Boolean(oauthLoading) || loading}
                title="Continuer avec Google"
                aria-label="Continuer avec Google"
                className="clay-social-btn w-12 h-12 flex items-center justify-center cursor-pointer disabled:opacity-60"
              >
                {oauthLoading === 'google' ? (
                  <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
                ) : (
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                      fill="#4285F4"
                    />
                    <path
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                      fill="#34A853"
                    />
                    <path
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                      fill="#FBBC05"
                    />
                    <path
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                      fill="#EA4335"
                    />
                  </svg>
                )}
              </button>

              {/* Facebook Button */}
              <button
                type="button"
                onClick={() => handleOAuthSignIn('facebook')}
                disabled={Boolean(oauthLoading) || loading}
                title="Continuer avec Facebook"
                aria-label="Continuer avec Facebook"
                className="clay-social-btn w-12 h-12 flex items-center justify-center cursor-pointer text-[#1877F2] disabled:opacity-60"
              >
                {oauthLoading === 'facebook' ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[#1877F2]" />
                ) : (
                  <svg className="w-5 h-5 fill-current" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
                  </svg>
                )}
              </button>
            </div>
          </div>

          {/* Footer toggle: Don't have an account? Sign Up */}
          <div className="pt-2 text-center">
            <p className="text-xs text-slate-500 font-medium">
              {authMode === 'login' ? (
                <>
                  Pas encore de compte ?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('register');
                      setGeneralError(null);
                    }}
                    className="font-bold text-[#6366F1] hover:underline cursor-pointer"
                  >
                    S&apos;inscrire
                  </button>
                </>
              ) : (
                <>
                  Déjà un compte ?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('login');
                      setGeneralError(null);
                    }}
                    className="font-bold text-[#6366F1] hover:underline cursor-pointer"
                  >
                    Se connecter
                  </button>
                </>
              )}
            </p>
          </div>
        </div>

        {/* Legal & Security links below card */}
        <div className="mt-4 flex items-center justify-center gap-3 sm:gap-4 text-[11px] text-slate-500 flex-wrap">
          <Link href="/mentions-legales" className="hover:text-slate-800 underline">
            Mentions Légales
          </Link>
          <span>•</span>
          <Link href="/confidentialite" className="hover:text-slate-800 underline">
            Confidentialité (ARTCI)
          </Link>
          <span>•</span>
          <Link href="/cgu" className="hover:text-slate-800 underline">
            CGU &amp; Mobile Money
          </Link>
        </div>
      </div>

      {/* Forgot Password Modal (Claymorphism White Card) */}
      {forgotPasswordOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in">
          <div className="w-full max-w-md bg-white border border-white rounded-[32px] p-6 sm:p-8 shadow-2xl space-y-4 text-slate-800">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-violet-50 text-[#8b5cf6] flex items-center justify-center">
                  <KeyRound className="w-4 h-4" />
                </div>
                <h3 className="font-bold text-sm text-slate-900">Réinitialisation du mot de passe</h3>
              </div>
              <button
                type="button"
                onClick={() => setForgotPasswordOpen(false)}
                className="text-slate-400 hover:text-slate-700 text-xs font-bold p-1 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
              <span
                className={`px-2.5 py-1 rounded-full border ${
                  resetStep === 'request'
                    ? 'bg-violet-600 text-white border-violet-600'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                1. E-mail
              </span>
              <span className="flex-1 h-px bg-slate-200" />
              <span
                className={`px-2.5 py-1 rounded-full border ${
                  resetStep === 'verify'
                    ? 'bg-violet-600 text-white border-violet-600'
                    : resetStep === 'confirm'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-slate-50 text-slate-400 border-slate-200'
                }`}
              >
                2. Code 6 chiffres
              </span>
              <span className="flex-1 h-px bg-slate-200" />
              <span
                className={`px-2.5 py-1 rounded-full border ${
                  resetStep === 'confirm'
                    ? 'bg-violet-600 text-white border-violet-600'
                    : 'bg-slate-50 text-slate-400 border-slate-200'
                }`}
              >
                3. Nouveau mot de passe
              </span>
            </div>

            {resetSuccess && (
              <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                <span>{resetSuccess}</span>
              </div>
            )}

            {resetError && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                <span>{resetError}</span>
              </div>
            )}

            <form onSubmit={handleForgotPasswordSubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor="reset-email" className="text-xs font-bold text-slate-700 block mb-1">
                  Votre Adresse Email
                </label>
                <input
                  id="reset-email"
                  type="email"
                  placeholder="contact@monentreprise.ci"
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  disabled={resetStep !== 'request'}
                  className="w-full px-4 py-2.5 text-xs rounded-full border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none focus:border-[#8b5cf6] focus:bg-white shadow-inner disabled:opacity-60"
                />
              </div>

              {resetStep === 'verify' && (
                <div className="space-y-2">
                  <label htmlFor="reset-code" className="text-xs font-bold text-slate-700 block mb-1">
                    Code de vérification à 6 chiffres
                  </label>
                  <input
                    id="reset-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    placeholder="••••••"
                    value={resetCode}
                    onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full px-4 py-3 text-center text-lg font-mono font-bold tracking-[0.5em] rounded-2xl border border-violet-300 bg-violet-50/40 text-slate-900 focus:outline-none focus:border-[#8b5cf6] focus:bg-white shadow-inner"
                  />
                  <div className="flex items-center justify-between text-[11px] px-1">
                    <span className="text-slate-500">Valable 10 minutes</span>
                    <button
                      type="button"
                      onClick={() => {
                        setResetStep('request');
                        setResetCode('');
                        setResetError(null);
                        setResetSuccess(null);
                      }}
                      className="text-violet-600 hover:underline font-semibold cursor-pointer"
                    >
                      Renvoyer un nouveau code
                    </button>
                  </div>
                </div>
              )}

              {resetStep === 'confirm' && (
                <div className="space-y-3">
                  <div>
                    <label htmlFor="reset-new-password" className="text-xs font-bold text-slate-700 block mb-1">
                      Nouveau mot de passe
                    </label>
                    <div className="relative">
                      <input
                        id="reset-new-password"
                        type={showNewPassword ? 'text' : 'password'}
                        placeholder="Minimum 8 caractères"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full px-4 py-2.5 pr-10 text-xs rounded-full border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none focus:border-[#8b5cf6] focus:bg-white shadow-inner"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPassword(!showNewPassword)}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                      >
                        {showNewPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="reset-confirm-password" className="text-xs font-bold text-slate-700 block mb-1">
                      Confirmer le nouveau mot de passe
                    </label>
                    <input
                      id="reset-confirm-password"
                      type={showNewPassword ? 'text' : 'password'}
                      placeholder="Répétez le mot de passe"
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      className="w-full px-4 py-2.5 text-xs rounded-full border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none focus:border-[#8b5cf6] focus:bg-white shadow-inner"
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setForgotPasswordOpen(false)}
                  className="px-4 py-2 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={resetLoading}
                  className="clay-btn-gradient px-4 py-2 rounded-full text-white font-bold text-xs flex items-center gap-2 shadow-md transition-all disabled:opacity-60 cursor-pointer"
                >
                  {resetLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  <span>
                    {resetStep === 'request'
                      ? 'Envoyer le code'
                      : resetStep === 'verify'
                      ? 'Vérifier le code'
                      : 'Enregistrer le nouveau mot de passe'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Legal Modals */}
      <LegalModal type={legalModalType} onClose={() => setLegalModalType(null)} />
    </div>
  );
}
