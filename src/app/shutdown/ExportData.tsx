"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { getMfaAssurance } from "@/lib/mfa";
import { isTauri, websiteHref } from "@/lib/platform";
import { getSupabaseClient, isAccessTokenExpired, isSupabaseConfigured, refreshSessionOnce } from "@/lib/supabase/client";

const SIGN_IN = "/login?next=/";

const BUTTON =
  "inline-flex min-h-11 items-center rounded-lg bg-white px-5 text-[15px] font-semibold text-[#131417] transition-colors hover:bg-[#dcdde1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

type State = "idle" | "working" | "done";

/** The signed-in session, renewed if it went stale, or null. */
async function currentSession() {
  if (!isSupabaseConfigured()) return null;
  const supabase = getSupabaseClient();
  const { data } = await supabase.auth.getSession();
  if (!isAccessTokenExpired(data.session)) return data.session;
  await refreshSessionOnce();
  const renewed = (await supabase.auth.getSession()).data.session;
  return isAccessTokenExpired(renewed) ? null : renewed;
}

/** Saves everything tied to your account as a file. Signed out, the button goes to sign-in first. */
export function ExportData() {
  const [email, setEmail] = useState<string | null>(null);
  const [state, setState] = useState<State>("idle");
  const [error, setError] = useState<string | null>(null);
  const [desktop, setDesktop] = useState(false);

  useEffect(() => {
    if (isTauri()) {
      setDesktop(true);
      return;
    }
    currentSession().then((session) => setEmail(session?.user.email ?? null), () => {});
  }, []);

  async function exportData() {
    setState("working");
    setError(null);
    try {
      if (!(await currentSession())) {
        window.location.assign(SIGN_IN);
        return;
      }
      const res = await apiFetch("/api/account/export");
      if (res.status === 401) {
        // Either the second sign-in step is still to do, which /login asks
        // for, or the session is dead and has to go before signing in again.
        const { mfaRequired } = await getMfaAssurance();
        if (!mfaRequired) await getSupabaseClient().auth.signOut({ scope: "local" });
        window.location.assign(SIGN_IN);
        return;
      }
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error);
      }
      const url = URL.createObjectURL(await res.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `disband-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState("done");
    } catch (err) {
      // Browsers word a broken download as a TypeError of their own.
      const ours = err instanceof Error && !(err instanceof TypeError) && err.name === "Error" && err.message;
      setError(ours || "Your export didn't finish. Check your connection and try again.");
      setState("idle");
    }
  }

  async function switchAccount() {
    await getSupabaseClient().auth.signOut({ scope: "local" }).catch(() => {});
    window.location.assign(SIGN_IN);
  }

  // The desktop app hands over to the browser, where signing in and saving the file work.
  if (desktop) {
    return (
      <div className="mt-8">
        <a href={websiteHref("/")} target="_blank" rel="noopener noreferrer" className={BUTTON}>
          Export my data on disband.dev
        </a>
      </div>
    );
  }

  return (
    <div className="mt-8">
      <button
        type="button"
        onClick={() => void exportData()}
        disabled={state === "working"}
        className={`${BUTTON} disabled:cursor-progress disabled:opacity-60`}
      >
        {state === "working" ? "Preparing your file…" : email ? "Export my data" : "Log in to export your data"}
      </button>
      {email && (
        <p className="mt-3 break-words text-[13px] text-[#8e9099]">
          Logged in as {email}.{" "}
          <button type="button" onClick={() => void switchAccount()} disabled={state === "working"} className="underline underline-offset-2 hover:text-white">
            Use another account
          </button>
        </p>
      )}
      <p role="status" className="mt-3 text-[14px] text-[#b9bbc2] empty:hidden">
        {state === "done" ? "Your file is in your downloads." : ""}
      </p>
      {error && <p role="alert" className="mt-3 text-[14px] text-[#ff8f8f]">{error}</p>}
    </div>
  );
}
