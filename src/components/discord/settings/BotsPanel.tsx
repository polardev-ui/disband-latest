"use client";

import { LoadingDots } from "@/components/ui/LoadingDots";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePresence } from "@/hooks/usePresence";
import { useApp } from "@/contexts/AppContext";
import { Hint, SettingRow, SettingsSection, settingsInputClass } from "./SettingsPrimitives";
import { BotTag } from "@/components/ui/BotTag";
import { IconClose, IconCopy } from "@/components/icons";
import { BOT_SCOPE_LABELS, BOT_SCOPE_ORDER } from "@/lib/bot-scopes";
import type { BotScope } from "@/lib/bot-auth";
import { apiFetch } from "@/lib/api";
import { confirmDialog } from "@/lib/dialogs";
import { useI18n } from "@/contexts/I18nContext";
import { friendlyMessage } from "@/lib/friendly-errors";

interface ManagedBot {
  id: string;
  user_id: string;
  name: string;
  avatar_url: string | null;
  scopes: BotScope[];
  token_prefix: string | null;
  revoked_at: string | null;
  last_seen_at: string | null;
  created_at: string;
}

const ALL_SCOPES = BOT_SCOPE_ORDER;

function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

async function postJson(url: string, body: unknown): Promise<{ ok: boolean; data: any }> {
  const res = await apiFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {

    data = { error: `Request failed (${res.status}).` };
  }
  return { ok: res.ok, data };
}

export function BotsPanel() {
  const { t } = useI18n();
  const { servers, profile } = useApp();
  const isAnonymous = profile?.account_type === "anonymous";
  const [bots, setBots] = useState<ManagedBot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newScopes, setNewScopes] = useState<BotScope[]>(["messages.read", "messages.write"]);
  const [createdToken, setCreatedToken] = useState<{ name: string; token: string } | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);

  const [invitingBot, setInvitingBot] = useState<ManagedBot | null>(null);
  const { mounted: inviteMounted, exiting: inviteExiting } = usePresence(!!invitingBot);
  const lastInvitingBotRef = useRef<ManagedBot | null>(null);
  if (invitingBot) lastInvitingBotRef.current = invitingBot;
  const shownInvitingBot = invitingBot ?? lastInvitingBotRef.current;
  const [inviteServerId, setInviteServerId] = useState("");
  const [inviteGeneral, setInviteGeneral] = useState(false);
  const [inviteScopes, setInviteScopes] = useState<BotScope[]>([]);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteLoading, setInviteLoading] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);

  const loadBots = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch("/api/bot/list");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not load bots.");
      setBots(data.bots ?? []);
    } catch (err) {
      setError(err instanceof Error ? friendlyMessage(err.message) : t("Could not load bots."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBots();
  }, [loadBots]);

  const activeBots = useMemo(() => bots.filter((b) => !b.revoked_at), [bots]);
  const revokedBots = useMemo(() => bots.filter((b) => b.revoked_at), [bots]);

  function toggleNewScope(scope: BotScope) {
    setNewScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function createBot() {
    setError(null);
    const name = newName.trim();
    if (!name) {
      setError(t("Give your bot a name."));
      return;
    }
    if (newScopes.length === 0) {
      setError(t("Pick at least one scope."));
      return;
    }
    setCreating(true);
    try {
      const { ok, data } = await postJson("/api/bot/register", { name, scopes: newScopes });
      if (!ok) throw new Error(data.error ?? "Could not create the bot.");
      setCreatedToken({ name: data.bot.name, token: data.token });
      setNewName("");
      await loadBots();
    } catch (err) {
      setError(err instanceof Error ? friendlyMessage(err.message) : t("Could not create the bot."));
    } finally {
      setCreating(false);
    }
  }

  async function revokeBot(bot: ManagedBot) {
    if (!(await confirmDialog({
      title: t("Revoke {name}", { name: bot.name }),
      body: t("Its token stops working immediately and can't be recovered."),
      confirmLabel: t("Revoke Bot"),
      action: async () => {
        setError(null);
        try {
          const { ok, data } = await postJson("/api/bot/revoke", { botId: bot.id });
          if (!ok) throw new Error(data.error ?? "Could not revoke the bot.");
          await loadBots();
        } catch (err) {
          setError(err instanceof Error ? friendlyMessage(err.message) : t("Could not revoke the bot."));
        }
      },
    }))) return;
  }

  const [editingBot, setEditingBot] = useState<ManagedBot | null>(null);
  const [editName, setEditName] = useState("");
  const [editAvatarUrl, setEditAvatarUrl] = useState("");
  const [editBannerUrl, setEditBannerUrl] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editScopes, setEditScopes] = useState<BotScope[]>([]);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  function openEdit(bot: ManagedBot) {
    setEditingBot(bot);
    setEditName(bot.name);
    setEditAvatarUrl(bot.avatar_url ?? "");
    setEditBannerUrl("");
    setEditBio("");
    setEditScopes([...bot.scopes]);
    setEditError(null);
  }

  async function saveEdit() {
    if (!editingBot) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const { ok, data } = await postJson("/api/bot/update", {
        botId: editingBot.id,
        name: editName.trim(),
        avatarUrl: editAvatarUrl.trim() || null,
        bannerUrl: editBannerUrl.trim() || null,
        bio: editBio.trim() || null,
        scopes: editScopes,
      });
      if (!ok) throw new Error(data.error ?? "Could not update the bot.");
      setEditingBot(null);
      await loadBots();
    } catch (err) {
      setEditError(err instanceof Error ? friendlyMessage(err.message) : t("Could not update the bot."));
    } finally {
      setEditSaving(false);
    }
  }

  function toggleEditScope(scope: BotScope) {
    setEditScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  function openInvite(bot: ManagedBot) {
    setInvitingBot(bot);
    setInviteServerId(servers[0]?.id ?? "");
    setInviteGeneral(false);
    setInviteScopes([...bot.scopes]);
    setInviteUrl(null);
    setInviteError(null);
    setInviteCopied(false);
  }

  async function generateInvite() {
    if (!invitingBot) return;
    if (!inviteGeneral && !inviteServerId) {
      setInviteError(t("Pick a space for the bot to join, or enable general invite."));
      return;
    }
    if (inviteScopes.length === 0) {
      setInviteError(t("Pick at least one scope to grant."));
      return;
    }
    setInviteLoading(true);
    setInviteError(null);
    try {
      const { ok, data } = await postJson("/api/bot/invites", {
        botId: invitingBot.id,
        serverId: inviteGeneral ? null : inviteServerId,
        scopes: inviteScopes,
        general: inviteGeneral,
      });
      if (!ok) throw new Error(data.error ?? "Could not create the invite.");
      setInviteUrl(data.invite_url);
    } catch (err) {
      setInviteError(err instanceof Error ? friendlyMessage(err.message) : t("Could not create the invite."));
    } finally {
      setInviteLoading(false);
    }
  }

  async function copyText(text: string, setCopied: (v: boolean) => void) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError(t("Could not copy to the clipboard."));
    }
  }

  return (
    <div className="pb-20">
      <SettingsSection
        title={t("Your bots")}
        description={
          activeBots.length >= 5
            ? t("You've reached the 5-bot limit. Revoke one to make room.")
            : t("Bots are self-hosted: you run the client code, and Disband relays messages to and from it. Create one and grab its token.")
        }
        action={
          isAnonymous ? undefined : (
            <button
              type="button"
              onClick={() => setCreatedToken(null)}
              className="rounded-md bg-brand px-3 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-brand-hover"
            >
              {t("New bot")}
            </button>
          )
        }
      >
        {isAnonymous && (
          <div className="border-b border-border-subtle px-4 py-4">
            <p className="text-[14px] leading-relaxed text-text-muted">
              {t("Anonymous accounts can’t create bots. Bots you were invited to can still be managed here.")}
            </p>
          </div>
        )}
        {createdToken && (
          <div className="border-b border-border-subtle bg-bg-accent/60 px-4 py-4">
            <p className="text-[14px] font-medium text-text-normal">
              {createdToken.name} created — this is your token:
            </p>
            <p className="mt-1 text-[13px] leading-relaxed text-status-dnd">
              {t("Copy it now. It's only shown once and can't be retrieved later.")}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md border border-border-subtle bg-bg-tertiary px-3 py-2 text-[13px] text-text-normal">
                {createdToken.token}
              </code>
              <button
                type="button"
                onClick={() => void copyText(createdToken.token, setTokenCopied)}
                className="shrink-0 rounded-md border border-border-subtle px-3 py-2 text-[13px] font-semibold text-text-normal transition-colors hover:bg-interactive-hover"
              >
                {tokenCopied ? t("Copied") : t("Copy")}
              </button>
            </div>
            <p className="mt-3 text-[13px] leading-relaxed text-text-muted">
              {t("Use it to connect the client:")}{" "}
              <code className="rounded bg-bg-tertiary px-1.5 py-0.5 text-[11.5px]">new Client(&#123; token: "…" &#125;)</code>.
              See the{" "}
              <a
                href="https://docs.disband.dev/docs/bots/"
                target="_blank"
                rel="noreferrer"
                className="text-brand hover:underline"
              >
                bot docs
              </a>{" "}
              for setup.
            </p>
          </div>
        )}

        {!createdToken && !isAnonymous && (
          <div className="border-b border-border-subtle px-4 py-4">
            <SettingRow label={t("Name")} stacked htmlFor="bot-new-name">
              <div className="flex items-start gap-2">
                <input
                  id="bot-new-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value.slice(0, 25))}
                  maxLength={25}
                  placeholder={t("Deploy Bot")}
                  className={settingsInputClass}
                />
                <button
                  type="button"
                  onClick={() => void createBot()}
                  disabled={creating}
                  className="shrink-0 rounded-md bg-brand px-4 py-2 text-[13px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
                >
                  {creating ? <LoadingDots size={6} className="mx-auto" /> : t("Create")}
                </button>
              </div>
            </SettingRow>
            <div className="mt-1">
              <div className="mb-1.5 text-[13px] text-text-muted">{t("Scopes")}</div>
              <div className="flex flex-wrap gap-2">
                {ALL_SCOPES.map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    aria-pressed={newScopes.includes(scope)}
                    onClick={() => toggleNewScope(scope)}
                    className="rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors"
                    style={
                      newScopes.includes(scope)
                        ? { borderColor: "var(--brand, #5865f2)", color: "var(--brand, #5865f2)" }
                        : undefined
                    }
                  >
                    {BOT_SCOPE_LABELS[scope].label}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11.5px] leading-relaxed text-text-muted">
                {t("A bot's reach in a space is the intersection of these scopes and what the space owner approves when they accept the invite.")}
              </p>
            </div>
          </div>
        )}

        {loading ? (
          <div className="px-4 py-6 text-center text-[13px] text-text-muted">{t("Loading…")}</div>
        ) : bots.length === 0 ? (
          <div className="px-4 py-6 text-center text-[13px] text-text-muted">
            {isAnonymous ? t("No bots here.") : t("No bots yet. Create your first one above.")}
          </div>
        ) : (
          <>
            {activeBots.map((bot) => (
              <div key={bot.id} className="border-b border-border-subtle px-4 py-3.5 last:border-b-0">
                <div className="flex items-center gap-2">
                  <BotTag profile={{ is_bot: true }} size="sm" />
                  <span className="truncate text-[14px] font-semibold text-text-normal">{bot.name}</span>
                  <Hint>{t("Token")}{" "}{bot.token_prefix}</Hint>
                  {bot.last_seen_at && <Hint>{t("Last seen")}{" "}{fmtDate(bot.last_seen_at)}</Hint>}
                  <div className="ml-auto flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(bot)}
                      className="rounded-md border border-border-subtle px-2.5 py-1 text-[13px] font-semibold text-text-normal transition-colors hover:bg-interactive-hover"
                    >
                      {t("Edit")}
                    </button>
                    <button
                      type="button"
                      onClick={() => openInvite(bot)}
                      className="rounded-md border border-border-subtle px-2.5 py-1 text-[13px] font-semibold text-text-normal transition-colors hover:bg-interactive-hover"
                    >
                      {t("Invite")}
                    </button>
                    <button
                      type="button"
                      onClick={() => void revokeBot(bot)}
                      className="rounded-md border border-status-dnd/40 px-2.5 py-1 text-[13px] font-semibold text-status-dnd transition-colors hover:bg-status-dnd/10"
                    >
                      {t("Revoke")}
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-[13px] text-text-muted">
                  {bot.scopes.length > 0 ? bot.scopes.join(" · ") : t("No scopes")} · created {fmtDate(bot.created_at)}
                </p>
              </div>
            ))}
            {revokedBots.length > 0 && (
              <div className="px-4 py-2">
                <p className="text-[11px] font-bold uppercase tracking-wide text-text-muted">
                  {t("Revoked")}
                </p>
                {revokedBots.map((bot) => (
                  <div key={bot.id} className="flex items-center gap-2 py-1.5">
                    <BotTag profile={{ is_bot: true }} size="sm" className="opacity-50" />
                    <span className="truncate text-[13px] text-text-muted line-through">{bot.name}</span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {error && <p className="px-4 py-2 text-[13px] text-status-dnd">{error}</p>}
      </SettingsSection>

      {profile?.is_bot && (
        <p className="text-[13px] text-text-muted">
          {t("You're signed in as a bot account, so bot management is disabled here.")}
        </p>
      )}

      {inviteMounted && shownInvitingBot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label={t("Close")}
            className={`absolute inset-0 bg-overlay-scrim overlay-fade${inviteExiting ? " overlay-fade-out" : ""}`}
            onClick={() => setInvitingBot(null)}
          />
          <div className={`modal-pop${inviteExiting ? " modal-pop-out" : ""} relative w-full max-w-md rounded-xl border border-border-subtle bg-bg-primary p-5 shadow-[var(--elevation-high)]`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-semibold text-text-normal">
                  {t("Invite")}{" "}{shownInvitingBot.name}
                </h3>
                <p className="mt-1 text-[13px] leading-relaxed text-text-muted">
                  {t("Generate a link and send it to the space's owner. They decide whether the bot joins.")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvitingBot(null)}
                className="text-text-muted hover:text-text-normal"
                aria-label={t("Close")}
              >
                <IconClose size={20} />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 flex items-center gap-2 text-[13px] font-medium text-text-normal">
                  <input
                    type="checkbox"
                    checked={inviteGeneral}
                    onChange={(e) => setInviteGeneral(e.target.checked)}
                    className="h-4 w-4 rounded border-border-subtle"
                  />
                  {t("General invite (recipient picks the space)")}
                </label>
                <p className="mb-2 text-[11.5px] text-text-muted">
                  {t("Anyone with the link can sign in and add the bot to a space they manage.")}
                </p>
              </div>

              {!inviteGeneral && (
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-text-normal" htmlFor="bot-invite-space">
                    {t("Space")}
                  </label>
                  <select
                    id="bot-invite-space"
                    value={inviteServerId}
                    onChange={(e) => setInviteServerId(e.target.value)}
                    className={settingsInputClass}
                  >
                    {servers.length === 0 && <option value="">{t("No spaces — join one first")}</option>}
                    {servers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-text-normal">
                  {t("Scopes the owner will be asked to grant")}
                </label>
                <div className="flex flex-wrap gap-2">
                  {shownInvitingBot.scopes.map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      aria-pressed={inviteScopes.includes(scope)}
                      onClick={() =>
                        setInviteScopes((prev) =>
                          prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
                        )
                      }
                      className="rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors"
                      style={
                        inviteScopes.includes(scope)
                          ? { borderColor: "var(--brand, #5865f2)", color: "var(--brand, #5865f2)" }
                          : undefined
                      }
                    >
                      {BOT_SCOPE_LABELS[scope].label}
                    </button>
                  ))}
                </div>
                {inviteScopes.length > 0 && (
                  <p className="mt-1.5 text-[11.5px] text-text-muted">
                    {inviteScopes.map((s) => BOT_SCOPE_LABELS[s].description).join(" ")}
                  </p>
                )}
              </div>

              {inviteUrl && (
                <div>
                  <label className="mb-1.5 block text-[13px] font-medium text-text-normal">
                    {t("Invite link")}
                  </label>
                  <div className="flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate rounded-md border border-border-subtle bg-bg-tertiary px-3 py-2 text-[12px] text-text-normal">
                      {inviteUrl}
                    </code>
                    <button
                      type="button"
                      onClick={() => void copyText(inviteUrl, setInviteCopied)}
                      className="flex shrink-0 items-center gap-1.5 rounded-md border border-border-subtle px-3 py-2 text-[13px] font-semibold text-text-normal transition-colors hover:bg-interactive-hover"
                    >
                      <IconCopy size={14} />
                      {inviteCopied ? t("Copied") : t("Copy")}
                    </button>
                  </div>
                  <p className="mt-1.5 text-[11.5px] leading-relaxed text-text-muted">
                    {t("Expires in 7 days or once approved/declined.")}
                  </p>
                </div>
              )}

              {inviteError && <p className="text-[13px] text-status-dnd">{inviteError}</p>}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setInvitingBot(null)}
                  className="rounded-md border border-border-subtle px-3 py-1.5 text-[13px] font-semibold text-text-normal transition-colors hover:bg-interactive-hover"
                >
                  {t("Close")}
                </button>
                {!inviteUrl && (
                  <button
                    type="button"
                    onClick={() => void generateInvite()}
                    disabled={inviteLoading}
                    className="rounded-md bg-brand px-3 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
                  >
                    {inviteLoading ? <LoadingDots size={6} className="mx-auto" /> : t("Generate invite link")}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {editingBot && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-lg border border-border-subtle bg-bg-primary p-6 shadow-[var(--elevation-high)]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-bold text-text-normal">{t("Edit bot")}</h3>
              <button type="button" onClick={() => setEditingBot(null)} className="text-text-muted hover:text-text-normal" aria-label={t("Close")}>
                <IconClose size={20} />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[13px] font-medium text-text-normal">{t("Name")}</label>
                <input value={editName} onChange={(e) => setEditName(e.target.value)} className={settingsInputClass} maxLength={25} />
              </div>
              <div>
                <label className="mb-1 block text-[13px] font-medium text-text-normal">{t("Avatar URL")}</label>
                <input value={editAvatarUrl} onChange={(e) => setEditAvatarUrl(e.target.value)} className={settingsInputClass} placeholder="https://..." />
              </div>
              <div>
                <label className="mb-1 block text-[13px] font-medium text-text-normal">{t("Banner URL")}</label>
                <input value={editBannerUrl} onChange={(e) => setEditBannerUrl(e.target.value)} className={settingsInputClass} placeholder="https://..." />
              </div>
              <div>
                <label className="mb-1 block text-[13px] font-medium text-text-normal">{t("Bio")}</label>
                <textarea value={editBio} onChange={(e) => setEditBio(e.target.value)} className={settingsInputClass} rows={3} maxLength={200} />
              </div>
              <div>
                <label className="mb-1.5 block text-[13px] font-medium text-text-normal">{t("Scopes")}</label>
                <div className="flex flex-wrap gap-2">
                  {ALL_SCOPES.map((scope) => (
                    <button
                      key={scope}
                      type="button"
                      aria-pressed={editScopes.includes(scope)}
                      onClick={() => toggleEditScope(scope)}
                      className="rounded-md border px-2.5 py-1.5 text-[12px] font-medium transition-colors"
                      style={
                        editScopes.includes(scope)
                          ? { borderColor: "var(--brand, #5865f2)", color: "var(--brand, #5865f2)" }
                          : undefined
                      }
                    >
                      {BOT_SCOPE_LABELS[scope].label}
                    </button>
                  ))}
                </div>
              </div>
              {editError && <p className="text-[13px] text-status-dnd">{editError}</p>}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setEditingBot(null)} className="rounded-md border border-border-subtle px-3 py-1.5 text-[13px] font-semibold text-text-normal transition-colors hover:bg-interactive-hover">
                {t("Cancel")}
              </button>
              <button
                type="button"
                onClick={() => void saveEdit()}
                disabled={editSaving || !editName.trim() || editScopes.length === 0}
                className="rounded-md bg-brand px-3 py-1.5 text-[13px] font-semibold text-white transition-colors hover:bg-brand-hover disabled:opacity-60"
              >
                {editSaving ? <LoadingDots size={6} className="mx-auto" /> : t("Save")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
