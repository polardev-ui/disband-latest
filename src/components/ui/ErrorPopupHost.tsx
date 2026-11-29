"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { currentErrorPopup, dismissErrorPopup, subscribeErrorPopup, type ErrorPopup } from "@/lib/error-popup";
import { BUILT_IN_PACKS, findSticker } from "@/lib/stickers";
import { StickerArt } from "@/components/discord/stickers/StickerArt";

const SAD = findSticker(BUILT_IN_PACKS, "spectre-sad");

/**
 * Draws the error popup (see lib/error-popup): Spectre looking sorry for
 * itself, the problem in plain words, and one button. It springs in, the
 * sticker gives a little wobble, and it eases out when dismissed.
 */
export function ErrorPopupHost() {
  const popup = useSyncExternalStore(subscribeErrorPopup, currentErrorPopup, () => null);
  // Keep the last popup on screen while it animates out.
  const [shown, setShown] = useState<ErrorPopup | null>(null);
  const [leaving, setLeaving] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (popup) {
      setShown(popup);
      setLeaving(false);
      return;
    }
    if (!shown) return;
    setLeaving(true);
    const t = window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, 160);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [popup]);

  useEffect(() => {
    if (!popup) return;
    const focus = window.requestAnimationFrame(() => buttonRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        dismissErrorPopup();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.cancelAnimationFrame(focus);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [popup]);

  if (!shown || typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[400] flex items-center justify-center p-4" role="presentation">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        onClick={dismissErrorPopup}
        className={`absolute inset-0 cursor-default bg-black/60 ${leaving ? "error-pop-scrim-out" : "error-pop-scrim"}`}
      />
      <div
        key={shown.id}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="error-pop-title"
        aria-describedby="error-pop-body"
        className={`relative w-full max-w-[400px] rounded-2xl border border-border-subtle bg-bg-floating px-6 pb-5 pt-2 text-center shadow-[var(--elevation-high)] ${leaving ? "error-pop-out" : "error-pop-in"}`}
      >
        {SAD && (
          <div className="error-pop-sticker mx-auto -mt-14 mb-1 h-[112px] w-[112px]">
            <StickerArt sticker={SAD} size={112} />
          </div>
        )}
        <h2 id="error-pop-title" className="text-[20px] font-bold leading-6 text-header-primary">
          {shown.title}
        </h2>
        <p id="error-pop-body" className="mt-2 text-[15px] leading-[22px] text-text-normal">
          {shown.message}
        </p>
        <button
          ref={buttonRef}
          type="button"
          onClick={dismissErrorPopup}
          className="mt-5 h-10 w-full rounded-lg bg-brand text-[15px] font-semibold text-white transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 focus-visible:ring-offset-2 focus-visible:ring-offset-bg-floating"
        >
          Okay
        </button>
      </div>
    </div>,
    document.body,
  );
}
