"use client";

import { LoadingDots } from "@/components/ui/LoadingDots";

import { useOverlayDismiss } from "@/hooks/useOverlayDismiss";

import { useState } from "react";
import { useI18n } from "@/contexts/I18nContext";
import { friendlyMessage } from "@/lib/friendly-errors";

export const FOLDER_COLORS = [
  "#5865f2",
  "#57f287",
  "#fee75c",
  "#eb459e",
  "#ed4245",
  "#e67e22",
  "#9b59b6",
  "#1abc9c",
  "#95a5ba",
];

interface ServerFolderDialogProps {
  title: string;
  initialName?: string;
  initialColor?: string;
  onClose: () => void;
  onSave: (name: string, color: string) => void | Promise<void>;
  exiting?: boolean;
}

export function ServerFolderDialog({ title, initialName = "", initialColor = FOLDER_COLORS[0], onClose, onSave, exiting }: ServerFolderDialogProps) {
  const { t } = useI18n();
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState(initialColor);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Always mounted when rendered (no `open` prop) — active unconditionally.
  // The input's local Escape handler is removed in favor of this stack.
  useOverlayDismiss(onClose);

  const save = async () => {
    if (!name.trim()) {
      setError(t("Give the folder a name."));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave(name.trim().slice(0, 32), color);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? friendlyMessage(e.message) : t("Could not save the folder."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`fixed inset-0 z-[90] flex items-center justify-center bg-overlay-scrim overlay-fade${exiting ? " overlay-fade-out" : ""} p-4`} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`modal-pop${exiting ? " modal-pop-out" : ""} w-full max-w-xs rounded-xl border border-border-subtle bg-bg-secondary p-5 shadow-[var(--elevation-high)]`}
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-bold text-text-normal">{title}</h2>
        <label className="mt-4 block text-xs font-bold uppercase tracking-wide text-text-muted">
          {t("Folder name")}
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void save();
            }}
            maxLength={32}
            placeholder={t("My folder")}
            className="mt-1.5 w-full rounded-md border border-divider bg-bg-tertiary px-3 py-2 text-sm font-normal normal-case tracking-normal text-text-normal outline-none placeholder:text-text-muted focus:border-[#00a8fc]"
          />
        </label>
        <p className="mb-1.5 mt-4 text-xs font-bold uppercase tracking-wide text-text-muted">{t("Folder color")}</p>
        <div className="flex flex-wrap gap-2">
          {FOLDER_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={t("Use color {c}", { c })}
              onClick={() => setColor(c)}
              style={{ backgroundColor: c }}
              className={`h-8 w-8 rounded-full transition-transform hover:scale-110 ${
                color === c ? "ring-2 ring-white ring-offset-2 ring-offset-bg-secondary" : ""
              }`}
            />
          ))}
        </div>
        {error && <p className="mt-3 text-[13px] text-status-dnd">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-md border border-divider py-2 text-sm font-medium text-text-normal transition-colors hover:bg-interactive-hover"
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void save()}
            className="flex-1 rounded-md bg-brand py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <LoadingDots size={6} className="mx-auto" /> : t("Save")}
          </button>
        </div>
      </div>
    </div>
  );
}
