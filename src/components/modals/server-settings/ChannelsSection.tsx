"use client";

import { LoadingDots } from "@/components/ui/LoadingDots";

import { useState } from "react";
import { useApp } from "@/contexts/AppContext";
import type { ChannelType } from "@/lib/supabase/types";
import { IconEdit, IconHash, IconPlus, IconSettings, IconSpeaker, IconStage, IconTrash, IconForum } from "@/components/icons";
import { SolidAnnouncementIcon } from "@/components/icons/SolidIcons";
import { ConfirmDialog, EmptyState, InlineError, Segmented, btn, enterStyle, iconBtn, iconBtnDanger } from "./ui";
import type { SectionProps } from "./types";
import { useI18n } from "@/contexts/I18nContext";

type ChannelLite = { id: string; name: string; type: string; category_id?: string | null; read_only?: boolean; is_stage?: boolean };

export function ChannelsSection({ onEditChannel }: SectionProps & {
  onEditChannel?: (channel: { id: string; name: string; type: string }) => void;
}) {
  const { t } = useI18n();
  const { channels: allChannels, categories, createChannel, renameChannel, deleteChannel, createCategory } = useApp();
  // Forum posts are channels too, but they live inside their forum, not here.
  const channels = allChannels.filter((ch) => !ch.parent_id);
  const [name, setName] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [type, setType] = useState<ChannelType | "stage">("text");
  const [categoryId, setCategoryId] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [deleting, setDeleting] = useState<ChannelLite | null>(null);

  async function create() {
    const clean = name.trim().slice(0, 100);
    if (!clean) return;
    setCreating(true);
    setError(null);
    const err = await createChannel({ name: clean, type, categoryId: categoryId || null });
    setCreating(false);
    if (err) setError(err);
    else setName("");
  }

  async function createCategoryNow() {
    const clean = categoryName.trim().slice(0, 100);
    if (!clean) return;
    setCreatingCategory(true);
    setError(null);
    const err = await createCategory(clean);
    setCreatingCategory(false);
    if (err) setError(err);
    else setCategoryName("");
  }

  async function commitRename(channel: ChannelLite) {
    const next = renameValue.trim().slice(0, 100);
    setRenamingId(null);
    if (!next || next === channel.name) return;
    const err = await renameChannel(channel.id, next);
    if (err) setError(err);
  }

  const groups: { id: string | null; name: string; items: ChannelLite[] }[] = [
    ...categories.map((c) => ({ id: c.id, name: c.name, items: channels.filter((ch) => ch.category_id === c.id) })),
    { id: null, name: "No category", items: channels.filter((ch) => !ch.category_id) },
    // A category is listed even while empty: hiding empty ones meant a new
    // category didn't appear here until a channel was put in it.
  ].filter((g) => g.id !== null || g.items.length > 0);

  let row = 0;

  return (
    <div className="pb-10">
      {/* Create */}
      <section className="mb-8 overflow-hidden rounded-lg bg-bg-secondary">
        <div className="flex flex-wrap items-center gap-3 px-5 py-4">
          <Segmented
            label={t("Channel type")}
            value={type}
            onChange={setType}
            options={[
              { value: "text", label: <><IconHash size={14} /> {t("Text")}</> },
              { value: "forum", label: <><IconForum size={14} /> {t("Forum")}</> },
              { value: "voice", label: <><IconSpeaker size={14} /> {t("Voice")}</> },
              { value: "stage", label: <><IconStage size={14} /> {t("Stage")}</> },
            ]}
          />
          {categories.length > 0 && (
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              aria-label={t("Category")}
              className="h-9 rounded-md border border-border-subtle bg-bg-tertiary px-2.5 text-[14px] text-text-normal outline-none focus:border-brand"
            >
              <option value="">{t("No category")}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          )}
        </div>
        <div className="flex gap-2 border-t border-border-subtle px-5 py-4">
          <label className="relative flex-1">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">
              {type === "text" ? <IconHash size={15} /> : type === "forum" ? <IconForum size={15} /> : type === "stage" ? <IconStage size={15} /> : <IconSpeaker size={15} />}
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value.slice(0, 100))}
              onKeyDown={(e) => {
                if (e.key === "Enter") void create();
              }}
              placeholder={type === "text" ? "new-channel" : type === "forum" ? "help-desk" : t("Lounge")}
              aria-label={t("New channel name")}
              className="h-10 w-full rounded-md border border-border-subtle bg-bg-tertiary pl-9 pr-3 text-[14px] text-text-normal outline-none placeholder:text-text-muted/70 focus:border-brand"
            />
          </label>
          <button type="button" onClick={() => void create()} disabled={creating || !name.trim()} className={`${btn.primary} h-10`}>
            <IconPlus size={15} /> {creating ? <LoadingDots size={6} className="mx-auto" /> : t("Create")}
          </button>
        </div>
      </section>

      <section className="mb-8 overflow-hidden rounded-lg bg-bg-secondary">
        <div className="px-5 py-4">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-text-muted">{t("Categories")}</h3>
          <div className="mt-3 flex gap-2">
            <input
              value={categoryName}
              onChange={(e) => setCategoryName(e.target.value.slice(0, 100))}
              onKeyDown={(e) => {
                if (e.key === "Enter") void createCategoryNow();
              }}
              placeholder={t("New category")}
              aria-label={t("New category name")}
              className="h-10 min-w-0 flex-1 rounded-md border border-border-subtle bg-bg-tertiary px-3 text-[14px] text-text-normal outline-none placeholder:text-text-muted/70 focus:border-brand"
            />
            <button
              type="button"
              onClick={() => void createCategoryNow()}
              disabled={creatingCategory || !categoryName.trim()}
              className={`${btn.primary} h-10`}
            >
              <IconPlus size={15} /> {creatingCategory ? <LoadingDots size={6} className="mx-auto" /> : t("Create")}
            </button>
          </div>
          {categories.length > 0 && (
            <p className="mt-3 text-[12px] leading-4 text-text-muted">
              {categories.length} {categories.length === 1 ? "category" : "categories"}:{" "}
              {categories.map((category) => category.name).join(" · ")}
            </p>
          )}
        </div>
      </section>

      <InlineError>{error}</InlineError>

      {groups.length === 0 ? (
        <div className="rounded-lg bg-bg-secondary">
          <EmptyState icon={<IconHash size={20} />} title={t("No channels yet")} body="Create the first one above." />
        </div>
      ) : (
        groups.map((group) => (
          <section key={group.id ?? "none"} className="mb-6 last:mb-0">
            <h3 className="mb-2 px-1 text-[12px] font-semibold uppercase tracking-[0.02em] text-text-muted">{group.name}</h3>
            <ul className="overflow-hidden rounded-lg bg-bg-secondary">
              {group.items.length === 0 && (
                <li className="flex h-[52px] items-center px-4 text-[13px] text-text-muted">{t("No channels in this category yet.")}</li>
              )}
              {group.items.map((c) => {
                const index = row++;
                const Icon = c.is_stage ? IconStage : c.type === "forum" ? IconForum : c.type === "voice" ? IconSpeaker : c.read_only ? SolidAnnouncementIcon : IconHash;
                return (
                  <li
                    key={c.id}
                    className="view-enter group flex h-[52px] items-center gap-3 border-b border-border-subtle px-4 last:border-b-0 hover:bg-interactive-hover/40"
                    style={enterStyle(index)}
                  >
                    <Icon size={17} className="shrink-0 text-text-muted" />
                    {renamingId === c.id ? (
                      <input
                        autoFocus
                        value={renameValue}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onBlur={() => void commitRename(c)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void commitRename(c);
                          if (e.key === "Escape") {
                            e.stopPropagation();
                            setRenamingId(null);
                          }
                        }}
                        aria-label={t("Rename {name}", { name: c.name })}
                        className="h-8 min-w-0 flex-1 rounded-xl border border-brand bg-bg-accent px-2.5 text-[14px] text-text-normal outline-none"
                      />
                    ) : (
                      <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-text-normal">{c.name}</span>
                    )}
                    <div className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
                      {onEditChannel && (
                        <button type="button" onClick={() => onEditChannel(c)} className={iconBtn} aria-label={t("Permissions for {name}", { name: c.name })} title={t("Permissions")}>
                          <IconSettings size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingId(c.id);
                          setRenameValue(c.name);
                        }}
                        className={iconBtn}
                        aria-label={t("Rename {name}", { name: c.name })}
                        title={t("Rename")}
                      >
                        <IconEdit size={16} />
                      </button>
                      <button type="button" onClick={() => setDeleting(c)} className={iconBtnDanger} aria-label={t("Delete {name}", { name: c.name })} title={t("Delete")}>
                        <IconTrash size={16} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      <ConfirmDialog
        open={!!deleting}
        title={deleting ? t("Delete {name}?", { name: `${deleting.type === "voice" ? "" : "#"}${deleting.name}` }) : ""}
        body="Every message in it is removed for good. This can't be undone."
        confirmLabel={t("Delete channel")}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          const err = await deleteChannel(deleting.id);
          if (err) setError(err);
          setDeleting(null);
        }}
      />
    </div>
  );
}
