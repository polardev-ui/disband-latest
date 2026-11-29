"use client";

import { LoadingDots } from "@/components/ui/LoadingDots";

import { useEffect, useRef, useState } from "react";
import { useApp } from "@/contexts/AppContext";
import { Logo } from "@/components/ui/Logo";
import {
  factorLabel,
  getPasskeyMfaStatus,
  listVerifiedMfaFactors,
  passkeysSupported,
  verifyPasskeyChallenge,
  verifyTotpChallenge,
  type MfaFactor,
} from "@/lib/mfa";
import { useI18n } from "@/contexts/I18nContext";

export function MfaChallengeScreen() {
  const { t } = useI18n();
  const { refreshMfaStatus, signOut } = useApp();
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [selectedFactorId, setSelectedFactorId] = useState<string>("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingFactors, setLoadingFactors] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [passkeyReady, setPasskeyReady] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoadingFactors(true);
    setLoadError(null);
    void (async () => {
      try {
        const [list, passkeyStatus] = await Promise.all([
          listVerifiedMfaFactors(),
          getPasskeyMfaStatus(),
        ]);
        if (cancelled) return;
        setFactors(list);
        setPasskeyReady(Boolean(passkeyStatus.data?.ready));
        setSelectedFactorId(list.find((f) => f.factor_type === "totp")?.id ?? list[0]?.id ?? "");
      } catch {
        if (!cancelled) setLoadError(t("Couldn’t load your security methods."));
      } finally {
        if (!cancelled) setLoadingFactors(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const totpFactors = factors.filter((f) => f.factor_type === "totp");

  async function submitTotp(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFactorId) return;
    setLoading(true);
    setError(null);
    const err = await verifyTotpChallenge(selectedFactorId, code);
    setLoading(false);
    if (err) {
      setError(err);
      return;
    }
    await finishSignIn();
  }

  // Everything the app loaded before this step came back empty (the
  // database hides it until the second step is done), so start the app
  // afresh at the full sign-in level rather than leave it blank.
  async function finishSignIn() {
    await refreshMfaStatus();
    window.location.reload();
  }

  async function verifyWithPasskey() {
    setLoading(true);
    setError(null);
    const err = await verifyPasskeyChallenge();
    if (err) {
      setLoading(false);
      setError(err);
      return;
    }
    await finishSignIn();
  }

  // Ask for the passkey straight away; the button stays for a retry, or for
  // browsers that only show the prompt after a click.
  const autoAsked = useRef(false);
  useEffect(() => {
    if (loadingFactors || !passkeyReady || autoAsked.current || !passkeysSupported()) return;
    autoAsked.current = true;
    void verifyWithPasskey();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadingFactors, passkeyReady]);

  if (loadingFactors) {
    return (
      <div className="flex app-screen items-center justify-center bg-bg-secondary text-text-muted">
        {t("Loading your security methods…")}
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex app-screen items-center justify-center bg-bg-secondary p-6">
        <div className="w-full max-w-sm rounded-lg bg-bg-secondary p-8 text-center shadow-[var(--elevation-high)]">
          <h1 className="text-xl font-bold text-text-normal">{t("Something went wrong")}</h1>
          <p className="mt-2 text-sm text-text-muted">{loadError}</p>
          <button
            type="button"
            onClick={() => setAttempt((a) => a + 1)}
            className="mt-4 w-full rounded bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover"
          >
            {t("Try again")}
          </button>
          <button
            type="button"
            onClick={() => void signOut()}
            className="mt-3 w-full text-sm text-text-link hover:underline"
          >
            {t("Sign out")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex app-screen items-center justify-center bg-bg-secondary p-6">
      <div className="w-full max-w-sm rounded-lg bg-bg-secondary p-8 shadow-[var(--elevation-high)]">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex justify-center">
            <Logo adaptive size={56} className="h-14 w-14" priority />
          </div>
          <h1 className="text-2xl font-bold text-text-normal">{t("Two-factor authentication")}</h1>
          <p className="mt-1 text-sm text-text-muted">
            {t("Verify it’s you with your passkey or authenticator app.")}
          </p>
        </div>

        {totpFactors.length > 0 && (
          <form onSubmit={submitTotp} className="space-y-4">
            {totpFactors.length > 1 && (
              <label className="block">
                <span className="mb-1.5 block text-[13px] font-semibold text-header-secondary">{t("Authenticator")}</span>
                <select
                  value={selectedFactorId}
                  onChange={(e) => setSelectedFactorId(e.target.value)}
                  className="w-full rounded bg-bg-accent px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-brand"
                >
                  {totpFactors.map((factor) => (
                    <option key={factor.id} value={factor.id}>
                      {factorLabel(factor)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className="mb-1.5 block text-[13px] font-semibold text-header-secondary">{t("Authentication code")}</span>
              <input
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="w-full rounded bg-bg-accent px-3 py-2.5 text-center text-lg tracking-[0.35em] outline-none focus:ring-2 focus:ring-brand"
                placeholder="000000"
              />
            </label>
            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="w-full rounded bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
            >
              {loading ? <LoadingDots size={6} className="mx-auto" /> : t("Verify code")}
            </button>
          </form>
        )}

        {passkeyReady && (
          <div className={totpFactors.length > 0 ? "mt-4 space-y-2" : "space-y-2"}>
            {totpFactors.length > 0 && (
              <p className="text-center text-xs uppercase tracking-wide text-text-muted">or</p>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => void verifyWithPasskey()}
              className="w-full rounded border border-divider bg-bg-accent py-2.5 text-sm font-semibold text-text-normal hover:bg-interactive-hover disabled:opacity-50"
            >
              {loading ? <LoadingDots size={6} className="mx-auto" /> : t("Use a passkey")}
            </button>
            <p className="text-center text-xs leading-4 text-text-muted">
              {t("Face ID, Touch ID, Windows Hello or a security key")}
            </p>
          </div>
        )}

        {totpFactors.length === 0 && !passkeyReady && (
          <p className="text-sm text-text-muted">
            {t("No verified security methods were found. Sign out and contact support if this keeps happening.")}
          </p>
        )}

        {error && <p role="alert" aria-live="polite" className="mt-3 text-sm text-status-dnd">{error}</p>}

        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-4 w-full text-sm text-text-link hover:underline"
        >
          {t("Sign out")}
        </button>
      </div>
    </div>
  );
}
