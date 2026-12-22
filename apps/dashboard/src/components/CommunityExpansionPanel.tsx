import { useCallback, useEffect, useState } from 'react';

type TabKey = 'confessions' | 'suggestions' | 'roles' | 'logs' | 'pranks';

interface Props {
  guildId: string;
  apiFetch: <T>(path: string, init?: RequestInit) => Promise<T>;
}

const LOG_CATEGORIES = [
  'member_join_leave',
  'member_profile_update',
  'message_delete',
  'message_edit',
  'message_bulk_delete',
  'voice_join_leave',
  'voice_move',
  'voice_mute_deafen',
  'role_change',
  'member_role_change',
  'channel_change',
  'channel_permission_change',
  'server_settings_change',
  'ban_unban',
  'timeout_change',
  'moderation_action',
  'confession_moderation',
  'suggestion_decision',
  'role_panel_change'
];

export function CommunityExpansionPanel({ guildId, apiFetch }: Props) {
  const [tab, setTab] = useState<TabKey>('confessions');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Confessions
  const [isOwner, setIsOwner] = useState(false);
  const [confessions, setConfessions] = useState<Array<{ id: number; content: string; status: string; authorId?: string }>>([]);
  const [reviewRequired, setReviewRequired] = useState(true);

  // Suggestions
  const [suggestions, setSuggestions] = useState<Array<{ id: number; content: string; status: string; upvotes: number; downvotes: number }>>([]);

  // Role Panels
  const [rolePanels, setRolePanels] = useState<Array<{ id: number; title: string; channelId: string }>>([]);

  // Server Logs
  const [logChannelId, setLogChannelId] = useState('');
  const [logEnabled, setLogEnabled] = useState(true);
  const [logCategories, setLogCategories] = useState<Record<string, boolean>>({});

  // Voice Pranks
  const [prankOptedIn, setPrankOptedIn] = useState<string[]>([]);

  const loadTab = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (tab === 'confessions') {
        const [settings, list] = await Promise.all([
          apiFetch<{ reviewRequired: boolean }>(`/api/community/confessions/settings?guildId=${encodeURIComponent(guildId)}`),
          apiFetch<{ isOwner: boolean; confessions: typeof confessions }>(`/api/community/confessions?guildId=${encodeURIComponent(guildId)}`)
        ]);
        setReviewRequired(settings.reviewRequired);
        setIsOwner(list.isOwner);
        setConfessions(list.confessions);
      } else if (tab === 'suggestions') {
        const res = await apiFetch<{ suggestions: typeof suggestions }>(`/api/community/suggestions?guildId=${encodeURIComponent(guildId)}`);
        setSuggestions(res.suggestions);
      } else if (tab === 'roles') {
        const res = await apiFetch<{ panels: typeof rolePanels }>(`/api/community/role-panels?guildId=${encodeURIComponent(guildId)}`);
        setRolePanels(res.panels);
      } else if (tab === 'logs') {
        const res = await apiFetch<{ defaultChannelId: string | null; enabled: boolean; categories: Record<string, boolean> }>(`/api/community/logs/settings?guildId=${encodeURIComponent(guildId)}`);
        setLogChannelId(res.defaultChannelId ?? '');
        setLogEnabled(res.enabled);
        setLogCategories(res.categories ?? {});
      } else if (tab === 'pranks') {
        const res = await apiFetch<{ optedInUserIds: string[] }>(`/api/community/voice-pranks?guildId=${encodeURIComponent(guildId)}`);
        setPrankOptedIn(res.optedInUserIds);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load community module.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, guildId, tab]);

  useEffect(() => {
    void loadTab();
  }, [loadTab]);

  const tabs: Array<{ id: TabKey; label: string }> = [
    { id: 'confessions', label: 'Confessions' },
    { id: 'suggestions', label: 'Suggestions' },
    { id: 'roles', label: 'Role Panels' },
    { id: 'logs', label: 'Server Logs' },
    { id: 'pranks', label: 'Voice Pranks' }
  ];

  return (
    <section className="rounded-xl border border-white/10 bg-[#121218] p-5 text-[#F2F0F4]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Community Expansion</h2>
          <p className="text-xs text-[#9895A0]">Confessions, Suggestions, Role Panels, Logs & Voice Pranks</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setNotice(null);
                setTab(t.id);
              }}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                tab === t.id ? 'bg-[#B9A1D6] text-[#0B0B0E]' : 'bg-[#191920] text-[#9895A0] hover:text-[#F2F0F4]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="mb-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>}
      {notice && <div className="mb-3 rounded-lg bg-[#B9A1D6]/15 px-3 py-2 text-xs text-[#B9A1D6]">{notice}</div>}
      {loading && <div className="py-6 text-center text-xs text-[#9895A0]">Loading...</div>}

      {!loading && tab === 'confessions' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between rounded-lg bg-[#191920] p-3">
            <span className="text-xs">Require Owner Approval: <strong>{reviewRequired ? 'Yes' : 'No'}</strong></span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={async () => {
                  await apiFetch('/api/community/confessions/settings', {
                    method: 'PUT',
                    body: JSON.stringify({ guildId, reviewRequired: !reviewRequired })
                  });
                  setReviewRequired(!reviewRequired);
                }}
                className="rounded bg-[#22222B] px-3 py-1 text-xs"
              >
                Toggle Approval
              </button>
              {isOwner && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await apiFetch<{ confessions: typeof confessions }>(`/api/community/confessions/owner-review?guildId=${encodeURIComponent(guildId)}`);
                    setConfessions(res.confessions);
                    setNotice('Loaded owner-only identity view.');
                  }}
                  className="rounded bg-[#B9A1D6] px-3 py-1 text-xs font-semibold text-[#0B0B0E]"
                >
                  Owner Identity Review
                </button>
              )}
            </div>
          </div>
          <div className="space-y-2">
            {confessions.map((c) => (
              <div key={c.id} className="rounded-lg bg-[#191920] p-3 text-xs">
                <div className="flex justify-between text-[#9895A0]">
                  <span>#{c.id} • {c.status.toUpperCase()}</span>
                  {c.authorId && <span className="text-[#B9A1D6]">Author ID: {c.authorId}</span>}
                </div>
                <p className="mt-1 text-sm text-[#F2F0F4]">{c.content}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {!loading && tab === 'suggestions' && (
        <div className="space-y-2">
          {suggestions.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#191920] p-3 text-xs">
              <div>
                <div className="font-semibold">#{s.id} • {s.status.toUpperCase()} (👍 {s.upvotes} / 👎 {s.downvotes})</div>
                <div className="text-sm text-[#F2F0F4]">{s.content}</div>
              </div>
              <div className="flex gap-1.5">
                {(['approved', 'in_progress', 'implemented', 'rejected'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/api/community/suggestions/${s.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({ guildId, status })
                      });
                      await loadTab();
                    }}
                    className="rounded bg-[#22222B] px-2 py-1 text-[11px] hover:bg-[#B9A1D6] hover:text-[#0B0B0E]"
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && tab === 'roles' && (
        <div className="space-y-2">
          {rolePanels.length === 0 ? (
            <p className="text-xs text-[#9895A0]">No role panels configured yet.</p>
          ) : (
            rolePanels.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded-lg bg-[#191920] px-3 py-2 text-sm">
                <span>{p.title} (Channel {p.channelId})</span>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/community/role-panels/${p.id}?guildId=${encodeURIComponent(guildId)}`, { method: 'DELETE' });
                    await loadTab();
                  }}
                  className="text-xs text-red-300"
                >
                  Delete
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {!loading && tab === 'logs' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              placeholder="Default Log Channel ID"
              value={logChannelId}
              onChange={(e) => setLogChannelId(e.target.value)}
              className="rounded-lg border border-white/10 bg-[#191920] px-3 py-2 text-sm text-[#F2F0F4]"
            />
            <button
              type="button"
              onClick={async () => {
                await apiFetch('/api/community/logs/settings', {
                  method: 'PUT',
                  body: JSON.stringify({ guildId, defaultChannelId: logChannelId || null, enabled: logEnabled, categories: logCategories })
                });
                setNotice('Server log settings saved.');
              }}
              className="rounded-lg bg-[#B9A1D6] px-4 py-2 text-xs font-semibold text-[#0B0B0E]"
            >
              Save Log Settings
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await apiFetch<{ sent: boolean; channelId: string }>(`/api/community/logs/test`, {
                    method: 'POST',
                    body: JSON.stringify({ guildId })
                  });
                  setNotice(`Sent sample Server Logs 2.0 test embed to channel ${res.channelId}.`);
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Failed to send test log.');
                }
              }}
              className="rounded-lg border border-[#B9A1D6]/40 bg-[#B9A1D6]/10 px-4 py-2 text-xs font-semibold text-[#CDB8E8] hover:bg-[#B9A1D6]/20"
            >
              Send Test Log
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {LOG_CATEGORIES.map((cat) => (
              <label key={cat} className="flex items-center gap-2 rounded bg-[#191920] px-2.5 py-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={logCategories[cat] !== false}
                  onChange={(e) => setLogCategories({ ...logCategories, [cat]: e.target.checked })}
                />
                <span>{cat}</span>
              </label>
            ))}
          </div>
        </div>
      )}

      {!loading && tab === 'pranks' && (
        <div className="space-y-2 text-xs">
          <p className="text-[#9895A0]">Consent-based voice prank opt-ins ({prankOptedIn.length} member(s)):</p>
          <div className="rounded-lg bg-[#191920] p-3">
            {prankOptedIn.length ? prankOptedIn.join(', ') : 'No members have opted in yet.'}
          </div>
        </div>
      )}
    </section>
  );
}
