import { useEffect, useState, type ReactNode } from 'react';
import { Disc3, AlertTriangle, CheckCircle2, X } from 'lucide-react';
import type { ProviderId } from '@sonora/shared';

export interface ToastMessage {
  id: string;
  tone: 'info' | 'success' | 'error';
  message: string;
}

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  local: 'Local Library',
  direct_stream: 'Direct Stream',
  soundcloud: 'SoundCloud',
  youtube: 'YouTube Music',
  bandcamp: 'Bandcamp',
  spotify_metadata: 'Spotify Link'
};

export function SurfaceCard({
  children,
  className = '',
  elevated = false
}: {
  children: ReactNode;
  className?: string;
  elevated?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border transition-all duration-200 ${
        elevated
          ? 'border-[#D8D4CC] bg-white shadow-[0_4px_16px_rgba(0,0,0,0.03)] dark:border-[#282835] dark:bg-[#181822]'
          : 'border-[#E5E2DC] bg-white/90 shadow-[0_1px_3px_rgba(0,0,0,0.02)] dark:border-[#20202B] dark:bg-[#12121A]'
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function SectionHeader({
  eyebrow,
  title,
  subtitle,
  action
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E5E2DC] pb-5 dark:border-[#252532]">
      <div>
        {eyebrow && (
          <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#FF523B]">
            {eyebrow}
          </p>
        )}
        <h1 className="font-editorial mt-1 text-3xl font-medium tracking-tight text-[#1A191B] dark:text-[#F3F1EC] sm:text-4xl">
          {title}
        </h1>
        {subtitle && <p className="mt-1.5 text-sm text-[#63606A] dark:text-[#9895A0]">{subtitle}</p>}
      </div>
      {action && <div className="flex items-center gap-2">{action}</div>}
    </div>
  );
}

export function StatusPill({
  status,
  label
}: {
  status: 'online' | 'offline' | 'connecting' | 'not_configured' | 'active';
  label: string;
}) {
  const styles =
    status === 'online' || status === 'active'
      ? 'border-[#FF523B]/30 bg-[#FF523B]/8 text-[#E63926] dark:border-[#FF523B]/40 dark:bg-[#FF523B]/15 dark:text-[#FF705C]'
      : status === 'connecting'
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
        : status === 'offline'
          ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          : 'border-[#E5E2DC] bg-[#F8F7F4] text-[#63606A] dark:border-[#282835] dark:bg-[#181822] dark:text-[#9895A0]';

  const dot =
    status === 'online' || status === 'active'
      ? 'bg-[#FF523B]'
      : status === 'connecting'
        ? 'bg-amber-500'
        : status === 'offline'
          ? 'bg-red-500'
          : 'bg-[#63606A]';

  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${styles}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function ArtworkFrame({
  src,
  alt,
  size = 'md'
}: {
  src?: string;
  alt: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [error, setError] = useState(false);

  useEffect(() => {
    setError(false);
  }, [src]);

  const dims =
    size === 'sm'
      ? 'h-11 w-11 rounded-xl'
      : size === 'md'
        ? 'h-16 w-16 rounded-2xl'
        : 'aspect-square w-full max-w-[340px] rounded-3xl';

  if (src && !error) {
    return (
      <img
        src={src}
        alt={alt}
        onError={() => setError(true)}
        className={`${dims} border border-[#E5E2DC] object-cover bg-[#F3F1EC] dark:border-[#282835] dark:bg-[#181822] shadow-xs`}
      />
    );
  }

  return (
    <div
      aria-label={alt}
      className={`${dims} flex shrink-0 items-center justify-center border border-[#E5E2DC] bg-[#F8F7F4] text-[#FF523B] dark:border-[#282835] dark:bg-[#181822] dark:text-[#FF6B56] shadow-xs`}
    >
      <Disc3 className={size === 'lg' ? 'h-20 w-20 stroke-[1.25] animate-spin-slow' : 'h-5 w-5 stroke-[1.5]'} />
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#D8D4CC] bg-white/60 p-8 text-center dark:border-[#282835] dark:bg-[#12121A]/60">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-[#E5E2DC] bg-[#F8F7F4] text-[#FF523B] dark:border-[#282835] dark:bg-[#181822] dark:text-[#FF6B56]">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-[#1A191B] dark:text-[#F3F1EC]">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[#63606A] dark:text-[#9895A0]">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-xl bg-[#E8E5DF] dark:bg-[#20202B] ${className}`} />;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  onConfirm,
  onCancel
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1A191B]/50 p-4 backdrop-blur-xs dark:bg-black/75"
    >
      <div className="w-full max-w-md rounded-2xl border border-[#E5E2DC] bg-white p-6 shadow-2xl dark:border-[#282835] dark:bg-[#181822]">
        <h2 className="font-editorial text-2xl font-medium text-[#1A191B] dark:text-[#F3F1EC]">{title}</h2>
        <p className="mt-2 text-sm leading-relaxed text-[#63606A] dark:text-[#9895A0]">{description}</p>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-[#E5E2DC] px-4 py-2 text-sm font-semibold text-[#1A191B] transition hover:bg-[#F3F1EC] dark:border-[#282835] dark:text-[#F3F1EC] dark:hover:bg-[#20202B]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-xl bg-[#FF523B] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#E63926] shadow-sm"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToastShelf({
  toasts,
  onDismiss
}: {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-4 top-4 z-50 flex w-full max-w-sm flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className="pointer-events-auto flex items-start gap-3 rounded-2xl border border-[#E5E2DC] bg-white px-4 py-3.5 text-sm text-[#1A191B] shadow-xl dark:border-[#282835] dark:bg-[#181822] dark:text-[#F3F1EC]"
        >
          {toast.tone === 'error' ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#FF523B]" />
          )}
          <p className="flex-1 leading-snug font-medium">{toast.message}</p>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="text-[#63606A] transition hover:text-[#1A191B] dark:text-[#9895A0] dark:hover:text-[#F3F1EC]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
