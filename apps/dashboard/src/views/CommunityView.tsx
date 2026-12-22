import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Gift,
  Image as ImageIcon,
  Mic,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Trophy,
  UserCheck
} from 'lucide-react';
import {
  isValidPublicHttpsUrl,
  type AutomodAction,
  type GuildExpansionOverview,
  type ServerExpansionSettingsUpdate,
  type ServerSettings
} from '@sonora/shared';
import { sonoraApi } from '../lib/api.ts';
import { CommunityExpansionPanel } from '../components/CommunityExpansionPanel.tsx';
import { deriveWelcomeGifPreviewState } from '../lib/welcome-gif-preview.ts';
import {
  EmptyState,
  SectionHeader,
  StatusPill,
  SurfaceCard
} from '../components/ui.tsx';

type CommunityTab = 'moderation' | 'welcome_vc' | 'leveling_events' | 'roles_config';

export function CommunityView({
  defaultGuildId,
  servers,
  onToast
}: {
  defaultGuildId: string;
  servers: ServerSettings[];
  onToast: (tone: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [selectedGuildId, setSelectedGuildId] = useState(defaultGuildId);
  const [activeTab, setActiveTab] = useState<CommunityTab>('moderation');
  const [data, setData] = useState<GuildExpansionOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Form states for settings & tools
  const [prefixInput, setPrefixInput] = useState('$');
  const [aliasNameInput, setAliasNameInput] = useState('');
  const [aliasTargetInput, setAliasTargetInput] = useState('');
  const [clearWarnTarget, setClearWarnTarget] = useState('');
  const [badWordInput, setBadWordInput] = useState('');
  const [whitelistIdInput, setWhitelistIdInput] = useState('');

  const [modLogCh, setModLogCh] = useState('');
  const [banAppealUrlInput, setBanAppealUrlInput] = useState('');
  const [warnPolicyInput, setWarnPolicyInput] = useState('');
  const [confessionCh, setConfessionCh] = useState('');
  const [welcomeCh, setWelcomeCh] = useState('');
  const [welcomeMsg, setWelcomeMsg] = useState('');
  const [welcomeGifInput, setWelcomeGifInput] = useState('');
  const [welcomeGifImgError, setWelcomeGifImgError] = useState(false);
  const [goodbyeCh, setGoodbyeCh] = useState('');
  const [goodbyeMsg, setGoodbyeMsg] = useState('');
  const [tempLobbyCh, setTempLobbyCh] = useState('');
  const [tempCatCh, setTempCatCh] = useState('');
  const [tempNameTmpl, setTempNameTmpl] = useState('{user} Channel');
  const [tempLimit, setTempLimit] = useState(0);
  const [levelUpCh, setLevelUpCh] = useState('');

  const loadOverview = useCallback(async () => {
    try {
      const res = await sonoraApi.getExpansionOverview(selectedGuildId);
      setData(res);
      setPrefixInput(res.prefix);
      setModLogCh(res.settings.modLogChannelId ?? '');
      setBanAppealUrlInput(res.settings.banAppealUrl ?? '');
      setWarnPolicyInput(res.settings.warnPolicyNote ?? '');
      setConfessionCh(res.settings.confessionChannelId ?? '');
      setWelcomeCh(res.settings.welcomeChannelId ?? '');
      setWelcomeMsg(res.settings.welcomeMessage);
      setWelcomeGifInput(res.settings.welcomeGifUrl ?? '');
      setWelcomeGifImgError(false);
      setGoodbyeCh(res.settings.goodbyeChannelId ?? '');
      setGoodbyeMsg(res.settings.goodbyeMessage);
      setTempLobbyCh(res.settings.tempVcLobbyChannelId ?? '');
      setTempCatCh(res.settings.tempVcCategoryId ?? '');
      setTempNameTmpl(res.settings.tempVcDefaultName);
      setTempLimit(res.settings.tempVcDefaultLimit);
      setLevelUpCh(res.settings.levelUpChannelId ?? '');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to load community overview.');
    } finally {
      setLoading(false);
    }
  }, [selectedGuildId, onToast]);

  useEffect(() => {
    setLoading(true);
    void loadOverview();
    const timer = setInterval(() => {
      void loadOverview();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadOverview]);

  async function applySettings(patch: ServerExpansionSettingsUpdate, successMsg: string) {
    setBusy(true);
    try {
      await sonoraApi.updateExpansionSettings(patch, selectedGuildId);
      await loadOverview();
      onToast('success', successMsg);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update setting.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePrefix() {
    setBusy(true);
    try {
      const res = await sonoraApi.updateGuildPrefix(prefixInput.trim(), selectedGuildId);
      await loadOverview();
      onToast('success', `Server prefix updated to "${res.prefix}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Invalid prefix.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateAlias() {
    if (!aliasNameInput.trim() || !aliasTargetInput.trim()) return;
    setBusy(true);
    try {
      await sonoraApi.createCustomAlias(
        aliasNameInput.trim(),
        aliasTargetInput.trim(),
        selectedGuildId
      );
      setAliasNameInput('');
      setAliasTargetInput('');
      await loadOverview();
      onToast('success', 'Custom alias saved.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to create alias.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteAlias(aliasName: string) {
    setBusy(true);
    try {
      await sonoraApi.deleteCustomAlias(aliasName, selectedGuildId);
      await loadOverview();
      onToast('info', `Removed alias "${aliasName}".`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to remove alias.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClearWarnings() {
    if (!clearWarnTarget.trim()) return;
    setBusy(true);
    try {
      const res = await sonoraApi.clearMemberWarnings(clearWarnTarget.trim(), selectedGuildId);
      setClearWarnTarget('');
      await loadOverview();
      onToast('success', `Cleared ${res.clearedCount} active warning(s).`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to clear warnings.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAutomodAction(action: AutomodAction) {
    if (!data) return;
    const current = data.settings.automod.actions;
    const next = current.includes(action)
      ? current.filter((a) => a !== action)
      : [...current, action];
    if (next.length === 0) {
      onToast('error', 'Select at least one AutoMod action.');
      return;
    }
    await applySettings({ automod: { actions: next } }, 'AutoMod actions updated.');
  }

  const welcomeGifState = data
    ? deriveWelcomeGifPreviewState({
        inputUrl: welcomeGifInput,
        savedUrl: data.settings.welcomeGifUrl,
        gifEnabled: data.settings.welcomeGifEnabled
      })
    : null;

  async function handleSaveWelcomeGif() {
    if (!welcomeGifState) return;
    if (welcomeGifState.status === 'invalid') {
      onToast('error', welcomeGifState.errorMessage || 'Enter a valid HTTPS GIF URL.');
      return;
    }
    if (welcomeGifState.status === 'empty') {
      onToast('error', 'Enter a GIF URL first or click Remove GIF.');
      return;
    }
    setWelcomeGifImgError(false);
    await applySettings(
      {
        welcomeGifUrl: welcomeGifState.previewUrl,
        welcomeGifEnabled: true
      },
      'Welcome GIF updated.'
    );
  }

  async function handleRemoveWelcomeGif() {
    setWelcomeGifInput('');
    setWelcomeGifImgError(false);
    await applySettings({ welcomeGifUrl: null }, 'Welcome GIF removed.');
  }

  async function handleSaveWelcomeSettings() {
    if (welcomeGifState?.status === 'invalid') {
      onToast('error', welcomeGifState.errorMessage || 'Fix the welcome GIF URL before saving.');
      return;
    }
    const patch: ServerExpansionSettingsUpdate = {
      welcomeChannelId: welcomeCh.trim() || null,
      welcomeMessage: welcomeMsg.trim() || undefined
    };
    if (welcomeGifState?.status === 'ready' && welcomeGifState.previewUrl) {
      patch.welcomeGifUrl = welcomeGifState.previewUrl;
    } else if (welcomeGifInput.trim() === '' && data?.settings.welcomeGifUrl) {
      patch.welcomeGifUrl = null;
    }
    await applySettings(patch, 'Welcome settings saved.');
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="All-in-One Community Suite"
        title="Moderation, Automation & Community"
        subtitle="Real-time SQLite configuration and live Discord state across moderation, AutoMod, welcome, Temp VCs, reaction roles, leveling, giveaways, confessions & aliases."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {servers.length > 0 && (
              <select
                value={selectedGuildId}
                onChange={(e) => setSelectedGuildId(e.target.value)}
                aria-label="Select Discord Server"
                className="rounded-xl border border-[#F2F0F4]/12 bg-[#121218] px-3 py-2 text-xs text-[#F2F0F4]"
              >
                {servers.map((srv) => (
                  <option key={srv.guildId} value={srv.guildId}>
                    {srv.guildName}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#F2F0F4]/12 bg-[#191920] px-3 py-2 text-xs font-medium text-[#F2F0F4] transition hover:border-[#B9A1D6]/40"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#B9A1D6]" />
              Refresh
            </button>
          </div>
        }
      />

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'moderation', label: 'Moderation & AutoMod' },
            { id: 'welcome_vc', label: 'Welcome & Goodbye' },
            { id: 'leveling_events', label: 'Leveling, Giveaways & Polls' },
            { id: 'roles_config', label: 'Reaction Roles, Confessions & Aliases' }
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
              activeTab === tab.id
                ? 'border-[#B9A1D6]/50 bg-[#B9A1D6]/15 text-[#F2F0F4]'
                : 'border-[#F2F0F4]/10 bg-[#121218] text-[#9895A0] hover:text-[#F2F0F4]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && !data ? (
        <SurfaceCard className="p-8 text-sm text-[#9895A0]">Loading community state...</SurfaceCard>
      ) : !data ? (
        <EmptyState
          icon={<ShieldAlert className="h-6 w-6 text-[#B9A1D6]" />}
          title="Unable to load guild expansion data"
          description="Confirm you are authenticated as an authorized operator."
        />
      ) : (
        <>
          {activeTab === 'moderation' && (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* AutoMod Configuration */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="flex items-center justify-between border-b border-[#F2F0F4]/8 pb-4">
                  <div className="flex items-center gap-2.5">
                    <ShieldAlert className="h-5 w-5 text-[#B9A1D6]" />
                    <div>
                      <h3 className="text-sm font-semibold text-[#F2F0F4]">AutoModeration & Anti-Spam</h3>
                      <p className="text-xs text-[#9895A0]">Admins & whitelisted roles/channels are exempt.</p>
                    </div>
                  </div>
                  <StatusPill
                    status={data.settings.automod.enabled ? 'active' : 'offline'}
                    label={data.settings.automod.enabled ? 'Active' : 'Disabled'}
                  />
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void applySettings(
                        { automod: { enabled: !data.settings.automod.enabled } },
                        `AutoMod ${data.settings.automod.enabled ? 'disabled' : 'enabled'}.`
                      )
                    }
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      data.settings.automod.enabled
                        ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                        : 'border-[#F2F0F4]/15 text-[#9895A0]'
                    }`}
                  >
                    {data.settings.automod.enabled ? 'Disable AutoMod' : 'Enable AutoMod'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void applySettings(
                        { automod: { blockInvites: !data.settings.automod.blockInvites } },
                        'Invite blocker updated.'
                      )
                    }
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      data.settings.automod.blockInvites
                        ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                        : 'border-[#F2F0F4]/15 text-[#9895A0]'
                    }`}
                  >
                    Block Invites: {data.settings.automod.blockInvites ? 'On' : 'Off'}
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1 text-xs text-[#9895A0]">
                    <span>Max Mentions</span>
                    <input
                      type="number"
                      min={2}
                      max={30}
                      defaultValue={data.settings.automod.maxMentions}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 2 && v <= 30 && v !== data.settings.automod.maxMentions) {
                          void applySettings({ automod: { maxMentions: v } }, 'Max mentions updated.');
                        }
                      }}
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-sm text-[#F2F0F4]"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-[#9895A0]">
                    <span>Spam Count</span>
                    <input
                      type="number"
                      min={3}
                      max={25}
                      defaultValue={data.settings.automod.spamMaxMessages}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 3 && v <= 25 && v !== data.settings.automod.spamMaxMessages) {
                          void applySettings({ automod: { spamMaxMessages: v } }, 'Spam threshold updated.');
                        }
                      }}
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-sm text-[#F2F0F4]"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-[#9895A0]">
                    <span>Duplicates</span>
                    <input
                      type="number"
                      min={2}
                      max={15}
                      defaultValue={data.settings.automod.duplicateThreshold}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 2 && v <= 15 && v !== data.settings.automod.duplicateThreshold) {
                          void applySettings({ automod: { duplicateThreshold: v } }, 'Duplicate limit updated.');
                        }
                      }}
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-sm text-[#F2F0F4]"
                    />
                  </label>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-[#9895A0]">Enforcement Actions</span>
                  <div className="flex flex-wrap gap-2">
                    {(['delete', 'warn', 'timeout'] as const).map((act) => (
                      <button
                        key={act}
                        type="button"
                        onClick={() => void handleToggleAutomodAction(act)}
                        className={`rounded-lg border px-2.5 py-1 text-xs capitalize ${
                          data.settings.automod.actions.includes(act)
                            ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/18 text-[#F2F0F4]'
                            : 'border-[#F2F0F4]/10 text-[#9895A0]'
                        }`}
                      >
                        {act}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Filtered Terms & Whitelisted Role/Channel IDs */}
                <div className="space-y-2 border-t border-[#F2F0F4]/8 pt-4">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={badWordInput}
                      onChange={(e) => setBadWordInput(e.target.value)}
                      placeholder="Add blocked whole word..."
                      className="flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                    />
                    <button
                      type="button"
                      disabled={busy || !badWordInput.trim()}
                      onClick={() => {
                        const word = badWordInput.trim().toLowerCase();
                        setBadWordInput('');
                        void applySettings(
                          { automod: { badWords: Array.from(new Set([...data.settings.automod.badWords, word])) } },
                          `Added "${word}" to filtered terms.`
                        );
                      }}
                      className="rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-medium text-[#0B0B0E]"
                    >
                      Add Word
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {data.settings.automod.badWords.map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() =>
                          void applySettings(
                            { automod: { badWords: data.settings.automod.badWords.filter((x) => x !== w) } },
                            `Removed "${w}".`
                          )
                        }
                        className="rounded-md border border-[#F2F0F4]/12 bg-[#191920] px-2 py-0.5 text-[11px] text-[#9895A0] hover:text-[#F2F0F4]"
                      >
                        {w} ×
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2 pt-2">
                    <input
                      type="text"
                      value={whitelistIdInput}
                      onChange={(e) => setWhitelistIdInput(e.target.value)}
                      placeholder="Exempt Role or Channel ID..."
                      className="flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                    />
                    <button
                      type="button"
                      disabled={busy || !whitelistIdInput.trim()}
                      onClick={() => {
                        const id = whitelistIdInput.trim();
                        setWhitelistIdInput('');
                        void applySettings(
                          {
                            automod: {
                              whitelistedChannelIds: Array.from(
                                new Set([...data.settings.automod.whitelistedChannelIds, id])
                              )
                            }
                          },
                          `Added channel ${id} to AutoMod whitelist.`
                        );
                      }}
                      className="rounded-lg border border-[#F2F0F4]/15 px-2.5 py-1 text-xs text-[#F2F0F4]"
                    >
                      + Channel
                    </button>
                    <button
                      type="button"
                      disabled={busy || !whitelistIdInput.trim()}
                      onClick={() => {
                        const id = whitelistIdInput.trim();
                        setWhitelistIdInput('');
                        void applySettings(
                          {
                            automod: {
                              whitelistedRoleIds: Array.from(
                                new Set([...data.settings.automod.whitelistedRoleIds, id])
                              )
                            }
                          },
                          `Added role ${id} to AutoMod whitelist.`
                        );
                      }}
                      className="rounded-lg border border-[#F2F0F4]/15 px-2.5 py-1 text-xs text-[#F2F0F4]"
                    >
                      + Role
                    </button>
                  </div>
                </div>
              </SurfaceCard>

              {/* Moderation Logs & Warnings */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F0F4]/8 pb-4">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F2F0F4]">Moderation Logs & Warnings</h3>
                    <p className="text-xs text-[#9895A0]">Persistent SQLite cases recorded by moderators & AutoMod.</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={modLogCh}
                      onChange={(e) => setModLogCh(e.target.value)}
                      placeholder="Mod Log Channel ID"
                      className="w-40 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1 text-xs text-[#F2F0F4]"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void applySettings(
                          { modLogChannelId: modLogCh.trim() || null },
                          'Moderation log channel saved.'
                        )
                      }
                      className="rounded-lg bg-[#B9A1D6] px-2.5 py-1 text-xs font-medium text-[#0B0B0E]"
                    >
                      Save
                    </button>
                  </div>
                </div>

                <div className="space-y-2 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F2F0F4]">Moderation DM Templates</span>
                    <span className="text-[11px] text-[#9895A0]">Shown in Ban &amp; Warning DMs</span>
                  </div>
                  <input
                    type="url"
                    value={banAppealUrlInput}
                    onChange={(e) => setBanAppealUrlInput(e.target.value)}
                    placeholder="Ban Appeal HTTPS URL (e.g. https://appeals.example.com)"
                    className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <input
                    type="text"
                    value={warnPolicyInput}
                    onChange={(e) => setWarnPolicyInput(e.target.value)}
                    maxLength={300}
                    placeholder="Warning escalation policy note (e.g. 3 warnings = 24h timeout)"
                    className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const cleanAppeal = banAppealUrlInput.trim();
                      if (cleanAppeal && !isValidPublicHttpsUrl(cleanAppeal)) {
                        onToast('error', 'Ban Appeal URL must be a valid public https:// URL.');
                        return;
                      }
                      void applySettings(
                        {
                          banAppealUrl: cleanAppeal || null,
                          warnPolicyNote: warnPolicyInput.trim() || null
                        },
                        'Moderation DM settings saved.'
                      );
                    }}
                    className="rounded-lg border border-[#B9A1D6]/45 bg-[#B9A1D6]/15 px-3 py-1 text-xs font-medium text-[#CDB8E8] hover:bg-[#B9A1D6]/25"
                  >
                    Save DM Policy
                  </button>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={clearWarnTarget}
                    onChange={(e) => setClearWarnTarget(e.target.value)}
                    placeholder="Clear active warnings for User ID..."
                    className="flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={busy || !clearWarnTarget.trim()}
                    onClick={() => void handleClearWarnings()}
                    className="rounded-lg border border-[#F2F0F4]/15 px-3 py-1.5 text-xs font-medium text-[#F2F0F4] hover:border-[#B9A1D6]/40"
                  >
                    Clear Warnings
                  </button>
                </div>

                <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
                  {data.modCases.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">No moderation cases logged for this guild yet.</p>
                  ) : (
                    data.modCases.map((c) => (
                      <div
                        key={c.id}
                        className="flex items-start justify-between gap-3 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="font-medium text-[#F2F0F4]">
                            #{c.caseNumber} · <span className="text-[#B9A1D6]">{c.action}</span>{' '}
                            {c.action === 'warn' && !c.active && (
                              <span className="text-[#9895A0]">(cleared)</span>
                            )}
                          </div>
                          <div className="text-[#9895A0]">
                            Target: {c.targetTag || c.targetId} · Mod: {c.moderatorTag || c.moderatorId}
                          </div>
                          {c.reason && <div className="text-[#F2F0F4]/85">{c.reason}</div>}
                        </div>
                        <span className="shrink-0 text-[11px] text-[#9895A0]">
                          {new Date(c.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>
            </div>
          )}

          {activeTab === 'welcome_vc' && (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Welcome & Goodbye Settings */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="flex items-center justify-between border-b border-[#F2F0F4]/8 pb-4">
                  <div className="flex items-center gap-2">
                    <UserCheck className="h-5 w-5 text-[#B9A1D6]" />
                    <div>
                      <h3 className="text-sm font-semibold text-[#F2F0F4]">Welcome & Goodbye</h3>
                      <p className="text-xs text-[#9895A0]">Variables: {'{user}'}, {'{username}'}, {'{server}'}, {'{memberCount}'}</p>
                    </div>
                  </div>
                </div>

                <div className="space-y-3 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#F2F0F4]">Welcome Messages</span>
                    <button
                      type="button"
                      onClick={() =>
                        void applySettings(
                          { welcomeEnabled: !data.settings.welcomeEnabled },
                          `Welcome messages ${data.settings.welcomeEnabled ? 'disabled' : 'enabled'}.`
                        )
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs ${
                        data.settings.welcomeEnabled
                          ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                          : 'border-[#F2F0F4]/12 text-[#9895A0]'
                      }`}
                    >
                      {data.settings.welcomeEnabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={welcomeCh}
                    onChange={(e) => setWelcomeCh(e.target.value)}
                    placeholder="Welcome Channel ID"
                    className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <textarea
                    rows={2}
                    value={welcomeMsg}
                    onChange={(e) => setWelcomeMsg(e.target.value)}
                    className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />

                  {/* Welcome GIF Controls & Live Preview */}
                  <div className="space-y-2.5 rounded-xl border border-[#F2F0F4]/8 bg-[#0B0B0E]/70 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <ImageIcon className="h-3.5 w-3.5 text-[#B9A1D6]" />
                        <span className="text-xs font-medium text-[#F2F0F4]">Welcome Card GIF</span>
                        {welcomeGifState?.providerLabel && (
                          <span className="rounded-md border border-[#B9A1D6]/30 bg-[#B9A1D6]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#CDB8E8]">
                            {welcomeGifState.providerLabel}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void applySettings(
                            { welcomeGifEnabled: !data.settings.welcomeGifEnabled },
                            `Welcome GIF ${data.settings.welcomeGifEnabled ? 'disabled' : 'enabled'}.`
                          )
                        }
                        className={`rounded-lg border px-2 py-0.5 text-[11px] transition ${
                          data.settings.welcomeGifEnabled
                            ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                            : 'border-[#F2F0F4]/12 text-[#9895A0]'
                        }`}
                      >
                        {data.settings.welcomeGifEnabled ? 'GIF Enabled' : 'GIF Disabled'}
                      </button>
                    </div>

                    <input
                      type="url"
                      value={welcomeGifInput}
                      onChange={(e) => {
                        setWelcomeGifInput(e.target.value);
                        setWelcomeGifImgError(false);
                      }}
                      placeholder="https://media.tenor.com/.../welcome.gif or Giphy / Discord CDN GIF"
                      aria-label="Welcome GIF URL"
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#121218] px-3 py-1.5 text-xs text-[#F2F0F4] placeholder:text-[#9895A0]/60"
                    />
                    <p className="text-[11px] text-[#9895A0]">
                      Supports HTTPS GIF links from Tenor, Giphy, Discord CDN, or direct <code className="text-[#CDB8E8]">.gif</code> URLs.
                    </p>

                    {welcomeGifState?.status === 'invalid' && welcomeGifState.errorMessage && (
                      <div
                        role="alert"
                        className="flex items-start gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-[11px] text-rose-200"
                      >
                        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span>{welcomeGifState.errorMessage}</span>
                      </div>
                    )}

                    {welcomeGifState?.status === 'ready' && welcomeGifState.previewUrl && (
                      <div className="space-y-2 rounded-lg border border-[#F2F0F4]/10 bg-[#121218] p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="font-medium text-[#F2F0F4]">
                            {welcomeGifState.isDirty ? 'Live GIF Preview' : 'Active Welcome GIF'}
                          </span>
                          <span className="text-[#9895A0]">
                            {!data.settings.welcomeGifEnabled
                              ? 'Currently disabled (standard card active)'
                              : welcomeGifState.normalizedFromShareUrl
                                ? 'Converted to animated CDN GIF'
                                : 'Animation preserved'}
                          </span>
                        </div>
                        {welcomeGifImgError ? (
                          <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-200">
                            {welcomeGifState.isSharePage
                              ? 'Tenor share page will be resolved when saved, or paste a direct media.tenor.com .gif URL to preview right away.'
                              : 'Preview image could not be loaded here. Verify the GIF URL is publicly accessible.'}
                          </div>
                        ) : (
                          <div className="overflow-hidden rounded-lg border border-[#F2F0F4]/10 bg-[#0B0B0E]">
                            <img
                              src={welcomeGifState.previewUrl}
                              alt="Welcome GIF preview"
                              onError={() => setWelcomeGifImgError(true)}
                              className="max-h-48 w-full object-contain"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busy || !welcomeGifState?.canSave}
                        onClick={() => void handleSaveWelcomeGif()}
                        className="rounded-lg border border-[#B9A1D6]/45 bg-[#B9A1D6]/15 px-2.5 py-1 text-xs font-medium text-[#CDB8E8] transition hover:bg-[#B9A1D6]/25 disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {data.settings.welcomeGifUrl ? 'Replace GIF' : 'Save GIF'}
                      </button>
                      {welcomeGifState?.canRemove && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRemoveWelcomeGif()}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#F2F0F4]/12 px-2.5 py-1 text-xs text-[#9895A0] transition hover:border-rose-400/40 hover:text-rose-200 disabled:opacity-45"
                        >
                          <Trash2 className="h-3 w-3" />
                          Remove GIF
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSaveWelcomeSettings()}
                    className="rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-medium text-[#0B0B0E]"
                  >
                    Save Welcome
                  </button>
                </div>

                <div className="space-y-3 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#F2F0F4]">Goodbye Messages</span>
                    <button
                      type="button"
                      onClick={() =>
                        void applySettings(
                          { goodbyeEnabled: !data.settings.goodbyeEnabled },
                          `Goodbye messages ${data.settings.goodbyeEnabled ? 'disabled' : 'enabled'}.`
                        )
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs ${
                        data.settings.goodbyeEnabled
                          ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                          : 'border-[#F2F0F4]/12 text-[#9895A0]'
                      }`}
                    >
                      {data.settings.goodbyeEnabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={goodbyeCh}
                    onChange={(e) => setGoodbyeCh(e.target.value)}
                    placeholder="Goodbye Channel ID"
                    className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <textarea
                    rows={2}
                    value={goodbyeMsg}
                    onChange={(e) => setGoodbyeMsg(e.target.value)}
                    className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void applySettings(
                        {
                          goodbyeChannelId: goodbyeCh.trim() || null,
                          goodbyeMessage: goodbyeMsg.trim() || undefined
                        },
                        'Goodbye settings saved.'
                      )
                    }
                    className="rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-medium text-[#0B0B0E]"
                  >
                    Save Goodbye
                  </button>
                </div>
              </SurfaceCard>
            </div>
          )}

          {activeTab === 'leveling_events' && (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Leveling Settings & Leaderboard */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="flex items-center justify-between border-b border-[#F2F0F4]/8 pb-4">
                  <div className="flex items-center gap-2">
                    <Trophy className="h-5 w-5 text-[#B9A1D6]" />
                    <div>
                      <h3 className="text-sm font-semibold text-[#F2F0F4]">Leveling, XP & Leaderboard</h3>
                      <p className="text-xs text-[#9895A0]">Anti-spam cooldown & duplicate-message protection.</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void applySettings(
                        { levelingEnabled: !data.settings.levelingEnabled },
                        `Leveling ${data.settings.levelingEnabled ? 'disabled' : 'enabled'}.`
                      )
                    }
                    className={`rounded-lg border px-2.5 py-1 text-xs ${
                      data.settings.levelingEnabled
                        ? 'border-[#B9A1D6]/45 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                        : 'border-[#F2F0F4]/12 text-[#9895A0]'
                    }`}
                  >
                    {data.settings.levelingEnabled ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="space-y-1 text-xs text-[#9895A0]">
                    <span>Min XP</span>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      defaultValue={data.settings.xpPerMessageMin}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 1 && v <= 500 && v !== data.settings.xpPerMessageMin) {
                          void applySettings({ xpPerMessageMin: v }, 'Min XP updated.');
                        }
                      }}
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-sm text-[#F2F0F4]"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-[#9895A0]">
                    <span>Max XP</span>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      defaultValue={data.settings.xpPerMessageMax}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 1 && v <= 500 && v !== data.settings.xpPerMessageMax) {
                          void applySettings({ xpPerMessageMax: v }, 'Max XP updated.');
                        }
                      }}
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-sm text-[#F2F0F4]"
                    />
                  </label>
                  <label className="space-y-1 text-xs text-[#9895A0]">
                    <span>Cooldown (s)</span>
                    <input
                      type="number"
                      min={5}
                      max={3600}
                      defaultValue={data.settings.xpCooldownSeconds}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v >= 5 && v <= 3600 && v !== data.settings.xpCooldownSeconds) {
                          void applySettings({ xpCooldownSeconds: v }, 'XP cooldown updated.');
                        }
                      }}
                      className="w-full rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-sm text-[#F2F0F4]"
                    />
                  </label>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={levelUpCh}
                    onChange={(e) => setLevelUpCh(e.target.value)}
                    placeholder="Level-up channel ID (blank = current channel)"
                    className="flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void applySettings(
                        { levelUpChannelId: levelUpCh.trim() || null },
                        'Level-up channel updated.'
                      )
                    }
                    className="rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-medium text-[#0B0B0E]"
                  >
                    Save
                  </button>
                </div>

                <div className="space-y-2 border-t border-[#F2F0F4]/8 pt-4">
                  <div className="text-xs font-medium text-[#F2F0F4]">Top XP & Reputation</div>
                  {data.leaderboard.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">No XP earned in this guild yet.</p>
                  ) : (
                    data.leaderboard.map((row, i) => (
                      <div
                        key={row.userId}
                        className="flex items-center justify-between rounded-xl border border-[#F2F0F4]/8 bg-[#121218] px-3 py-2 text-xs"
                      >
                        <span className="text-[#F2F0F4]">
                          #{i + 1} · {row.username || row.userId}
                        </span>
                        <span className="text-[#B9A1D6]">
                          Lv. {row.level} · {row.xp} XP · +{row.reputation} rep
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>

              {/* Giveaways & Active Polls */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="flex items-center gap-2 border-b border-[#F2F0F4]/8 pb-4">
                  <Gift className="h-5 w-5 text-[#B9A1D6]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#F2F0F4]">Giveaways & Persistent Polls</h3>
                    <p className="text-xs text-[#9895A0]">End or reroll giveaways and close active polls safely.</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-medium text-[#F2F0F4]">Giveaways ({data.giveaways.length})</div>
                  {data.giveaways.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">No giveaways recorded yet.</p>
                  ) : (
                    data.giveaways.slice(0, 8).map((gw) => (
                      <div
                        key={gw.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3 text-xs"
                      >
                        <div>
                          <div className="font-medium text-[#F2F0F4]">{gw.prize}</div>
                          <div className="text-[#9895A0]">
                            Status: {gw.status} · {gw.entryCount} entries · {gw.winnerCount} winner(s)
                          </div>
                        </div>
                        <div className="flex gap-2">
                          {gw.status === 'active' ? (
                            <button
                              type="button"
                              onClick={async () => {
                                await sonoraApi.endGiveaway(gw.id, false);
                                await loadOverview();
                                onToast('success', 'Giveaway ended.');
                              }}
                              className="rounded-lg border border-[#B9A1D6]/40 px-2.5 py-1 text-xs text-[#B9A1D6]"
                            >
                              End Now
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={async () => {
                                await sonoraApi.endGiveaway(gw.id, true);
                                await loadOverview();
                                onToast('info', 'Giveaway winners rerolled.');
                              }}
                              className="rounded-lg border border-[#F2F0F4]/15 px-2.5 py-1 text-xs text-[#F2F0F4]"
                            >
                              Reroll
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2 border-t border-[#F2F0F4]/8 pt-4">
                  <div className="text-xs font-medium text-[#F2F0F4]">Polls ({data.polls.length})</div>
                  {data.polls.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">No persistent polls recorded yet.</p>
                  ) : (
                    data.polls.slice(0, 6).map((poll) => (
                      <div
                        key={poll.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3 text-xs"
                      >
                        <div>
                          <div className="font-medium text-[#F2F0F4]">{poll.question}</div>
                          <div className="text-[#9895A0]">
                            {poll.totalVotes} vote(s) · {poll.closed ? 'Closed' : 'Open'}
                          </div>
                        </div>
                        {!poll.closed && (
                          <button
                            type="button"
                            onClick={async () => {
                              await sonoraApi.closePoll(poll.id);
                              await loadOverview();
                              onToast('info', 'Poll closed.');
                            }}
                            className="rounded-lg border border-[#F2F0F4]/15 px-2.5 py-1 text-xs text-[#F2F0F4]"
                          >
                            Close
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>
            </div>
          )}

          {activeTab === 'roles_config' && (
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Server Prefix & Custom Aliases */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="flex items-center gap-2 border-b border-[#F2F0F4]/8 pb-4">
                  <Sparkles className="h-5 w-5 text-[#B9A1D6]" />
                  <div>
                    <h3 className="text-sm font-semibold text-[#F2F0F4]">Server Prefix & Custom Aliases</h3>
                    <p className="text-xs text-[#9895A0]">Immediately synchronized with the live Discord bot.</p>
                  </div>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={prefixInput}
                    onChange={(e) => setPrefixInput(e.target.value)}
                    placeholder="Custom prefix (e.g. $, !, s!)"
                    className="flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-sm text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSavePrefix()}
                    className="rounded-lg bg-[#B9A1D6] px-3.5 py-1.5 text-xs font-medium text-[#0B0B0E]"
                  >
                    Update Prefix
                  </button>
                </div>

                <div className="flex items-center justify-between rounded-xl border border-[#F2F0F4]/8 bg-[#121218] px-3.5 py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-[#F2F0F4]">Sticky Now Playing Controls</div>
                    <div className="text-[#9895A0]">
                      Keep the latest control card at the bottom of your active music channel.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void applySettings(
                        { stickyNowPlaying: !data.settings.stickyNowPlaying },
                        `Sticky Now Playing controls ${!data.settings.stickyNowPlaying ? 'enabled' : 'disabled'}.`
                      )
                    }
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      data.settings.stickyNowPlaying
                        ? 'border-[#B9A1D6]/40 bg-[#B9A1D6]/15 text-[#CDB8E8]'
                        : 'border-[#F2F0F4]/15 text-[#9895A0]'
                    }`}
                  >
                    {data.settings.stickyNowPlaying ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={aliasNameInput}
                    onChange={(e) => setAliasNameInput(e.target.value)}
                    placeholder="Alias (e.g. np2)"
                    className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <input
                    type="text"
                    value={aliasTargetInput}
                    onChange={(e) => setAliasTargetInput(e.target.value)}
                    placeholder="Target (e.g. nowplaying)"
                    className="rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-2.5 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={busy || !aliasNameInput.trim() || !aliasTargetInput.trim()}
                    onClick={() => void handleCreateAlias()}
                    className="rounded-lg border border-[#B9A1D6]/40 bg-[#B9A1D6]/15 px-3 py-1.5 text-xs font-medium text-[#CDB8E8]"
                  >
                    Add Alias
                  </button>
                </div>

                <div className="space-y-1.5">
                  {data.aliases.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">No custom aliases configured.</p>
                  ) : (
                    data.aliases.map((al) => (
                      <div
                        key={al.aliasName}
                        className="flex items-center justify-between rounded-lg border border-[#F2F0F4]/8 bg-[#121218] px-3 py-2 text-xs"
                      >
                        <span className="text-[#F2F0F4]">
                          <code>
                            {data.prefix}
                            {al.aliasName}
                          </code>{' '}
                          → <code>{al.targetCommand}</code>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteAlias(al.aliasName)}
                          className="text-[#9895A0] hover:text-rose-300"
                          aria-label={`Delete alias ${al.aliasName}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>

              {/* Reaction Roles & Confessions */}
              <SurfaceCard elevated className="space-y-5 p-6">
                <div className="border-b border-[#F2F0F4]/8 pb-4">
                  <h3 className="text-sm font-semibold text-[#F2F0F4]">Reaction Roles & Confessions</h3>
                  <p className="text-xs text-[#9895A0]">Confessions hide public senders; reported abuse stays reviewable by admins.</p>
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={confessionCh}
                    onChange={(e) => setConfessionCh(e.target.value)}
                    placeholder="Confession Destination Channel ID"
                    className="flex-1 rounded-lg border border-[#F2F0F4]/12 bg-[#0B0B0E] px-3 py-1.5 text-xs text-[#F2F0F4]"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void applySettings(
                        { confessionChannelId: confessionCh.trim() || null },
                        'Confession destination channel updated.'
                      )
                    }
                    className="rounded-lg bg-[#B9A1D6] px-3 py-1.5 text-xs font-medium text-[#0B0B0E]"
                  >
                    Save Channel
                  </button>
                </div>

                <div className="space-y-2 border-t border-[#F2F0F4]/8 pt-4">
                  <div className="text-xs font-medium text-[#F2F0F4]">
                    Reaction Role Panels ({data.reactionPanels.length})
                  </div>
                  {data.reactionPanels.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">
                      Use <code>{data.prefix}reactionrole create Title | Desc</code> in Discord to create button role panels.
                    </p>
                  ) : (
                    data.reactionPanels.map((panel) => (
                      <div
                        key={panel.id}
                        className="flex items-center justify-between rounded-xl border border-[#F2F0F4]/8 bg-[#121218] p-3 text-xs"
                      >
                        <div>
                          <div className="font-medium text-[#F2F0F4]">
                            {panel.title} <span className="text-[#9895A0]">({panel.id})</span>
                          </div>
                          <div className="text-[#9895A0]">
                            {panel.items.length} role(s): {panel.items.map((i) => i.label).join(', ') || 'None'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await sonoraApi.deleteReactionPanel(panel.id);
                            await loadOverview();
                            onToast('info', 'Reaction role panel deleted.');
                          }}
                          className="text-[#9895A0] hover:text-rose-300"
                          aria-label={`Delete panel ${panel.id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                <div className="space-y-2 border-t border-[#F2F0F4]/8 pt-4">
                  <div className="text-xs font-medium text-[#F2F0F4]">
                    Recent Confessions ({data.recentConfessions.length})
                  </div>
                  {data.recentConfessions.length === 0 ? (
                    <p className="text-xs text-[#9895A0]">No confessions recorded yet.</p>
                  ) : (
                    data.recentConfessions.slice(0, 5).map((c) => (
                      <div
                        key={c.id}
                        className="rounded-lg border border-[#F2F0F4]/8 bg-[#121218] p-2.5 text-xs"
                      >
                        <div className="flex justify-between text-[#9895A0]">
                          <span>Confession #{c.confessionNumber}</span>
                          <span>{c.reportedCount > 0 ? `${c.reportedCount} report(s)` : 'Clear'}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[#F2F0F4]">{c.content}</p>
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>
            </div>
          )}
        </>
      )}

      {selectedGuildId && (
        <CommunityExpansionPanel
          guildId={selectedGuildId}
          apiFetch={async <T,>(path: string, init?: RequestInit): Promise<T> => {
            const res = await fetch(path, {
              ...init,
              headers: {
                'Content-Type': 'application/json',
                ...(init?.headers ?? {})
              },
              credentials: 'include'
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error((body as { error?: string }).error || `Request failed (${res.status})`);
            }
            return (await res.json()) as T;
          }}
        />
      )}
    </div>
  );
}
