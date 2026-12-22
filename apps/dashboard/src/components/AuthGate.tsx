import { useState, type FormEvent } from 'react';
import { Lock, ArrowRight, ShieldCheck } from 'lucide-react';
import type { HealthResponse } from '@sonora/shared';
import { StatusPill, SurfaceCard } from './ui.tsx';

export function AuthGate({
  hostName,
  health,
  onLogin
}: {
  hostName: string;
  health: HealthResponse | null;
  onLogin: (passcode: string) => Promise<void>;
}) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onLogin(passcode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F3F1EC] px-6 py-12 dark:bg-[#0F0F13]">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#FF523B]">
            Private Music Ecosystem
          </p>
          <h1 className="font-editorial mt-2 text-5xl font-medium tracking-tight text-[#1A191B] dark:text-[#F3F1EC]">
            Teaa~
          </h1>
          <p className="mt-2 text-sm italic text-[#63606A] dark:text-[#9895A0]">Where Your Community Comes Alive.</p>
        </div>

        <SurfaceCard elevated className="p-7 shadow-xl">
          <div className="flex items-center justify-between border-b border-[#E5E2DC] pb-4 dark:border-[#282835]">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-[#1A191B] dark:text-[#F3F1EC]">
              <Lock className="h-4 w-4 text-[#FF523B]" />
              <span>Operator Access</span>
            </div>
            <StatusPill
              status={health?.database.connected ? 'online' : 'offline'}
              label={health?.database.connected ? 'API Ready' : 'API Connecting'}
            />
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="sonora-passcode"
                className="block text-xs font-semibold uppercase tracking-wider text-[#63606A] dark:text-[#9895A0]"
              >
                Dashboard Passcode
              </label>
              <input
                id="sonora-passcode"
                type="password"
                autoFocus
                required
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter private host passcode"
                className="mt-2 w-full rounded-xl border border-[#E5E2DC] bg-[#F8F7F4] px-4 py-3 text-sm text-[#1A191B] placeholder-[#63606A]/60 transition focus:border-[#FF523B] focus:outline-none dark:border-[#282835] dark:bg-[#12121A] dark:text-[#F3F1EC] dark:placeholder-[#9895A0]/60"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || passcode.length === 0}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF523B] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#E63926] shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>{submitting ? 'Verifying...' : 'Unlock Teaa~'}</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>

          <div className="mt-5 flex items-start gap-2.5 border-t border-[#E5E2DC] pt-4 text-xs text-[#63606A] dark:border-[#282835] dark:text-[#9895A0]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#FF523B]" />
            <span>
              Host: <strong className="text-[#1A191B] dark:text-[#F3F1EC]">{hostName}</strong>. Local development
              passcode is configured via <code className="text-[#FF523B]">DASHBOARD_PASSCODE</code>{' '}
              in <code className="text-[#FF523B]">.env</code>.
            </span>
          </div>
        </SurfaceCard>
      </div>
    </div>
  );
}
