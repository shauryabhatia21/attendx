import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, CheckCircle2, Download, Share, X } from 'lucide-react';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { AttendXLogo } from './AttendXLogo';

function getHostedHttpsUrl(): string | null {
  const env = import.meta.env as Record<string, string | boolean | undefined> | undefined;
  const configuredUrl =
    typeof env?.VITE_PUBLIC_APP_URL === 'string' ? env.VITE_PUBLIC_APP_URL.trim() : '';
  if (configuredUrl && /^https:\/\//i.test(configuredUrl)) {
    return configuredUrl.endsWith('/') ? configuredUrl : `${configuredUrl}/`;
  }
  return null;
}

export function InstallAppButton() {
  const { isInstalled, platform, isSecureContext, promptInstall } = usePwaInstall();
  const [actionSheetOpen, setActionSheetOpen] = useState(false);

  const hostedHttpsUrl = getHostedHttpsUrl();

  useEffect(() => {
    if (!actionSheetOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setActionSheetOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [actionSheetOpen]);

  if (isInstalled) {
    return null;
  }

  async function handleDownloadClick() {
    // 1. Direct native browser 1-tap Install popup (Android & Desktop Chrome/Edge over HTTPS or localhost)
    const outcome = await promptInstall();
    if (outcome !== 'manual') {
      return;
    }

    // 2. If user is on plain HTTP (e.g. LAN preview), jump cleanly to HTTPS hosted app where 1-tap Chrome install works directly
    if (!isSecureContext && hostedHttpsUrl) {
      setActionSheetOpen(true);
      return;
    }

    // 3. On iOS/mobile browsers with Share sheet, invoke native Share directly (no wall of instructions)
    if (
      (platform === 'ios' || platform === 'android') &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: 'AttendX — Track. Plan. Stay Safe.',
          text: 'Add AttendX to your Home Screen',
          url: window.location.origin,
        });
        return;
      } catch {
        // User cancelled share sheet or platform rejected share; open compact direct-action sheet
      }
    }

    setActionSheetOpen(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleDownloadClick()}
        aria-label="Download"
        title="Install AttendX App"
        className="font-display ax-hover-lift group inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-[11px] leading-none font-semibold tracking-[-0.01em] whitespace-nowrap text-[var(--text-primary)] shadow-2xs transition-all duration-200 hover:border-[var(--primary)] hover:text-[var(--primary)] active:scale-95 sm:h-9 sm:gap-1.5 sm:px-3.5 sm:text-xs"
      >
        <Download
          className="ax-ui-install-ping h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-hover:translate-y-0.5 sm:h-4 sm:w-4"
          strokeWidth={2.2}
          aria-hidden="true"
        />
        <span>Download</span>
      </button>

      {actionSheetOpen && typeof document !== 'undefined'
        ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Install AttendX"
            onClick={(event) => {
              if (event.target === event.currentTarget) {
                setActionSheetOpen(false);
              }
            }}
            className="animate-backdrop-fade fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          >
            <div className="attendx-card ax-ui-modal-spring max-h-[90dvh] w-full max-w-sm space-y-4 overflow-y-auto p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <AttendXLogo size={42} className="shrink-0" />
                  <div>
                    <h2 className="font-display text-lg font-extrabold text-[var(--text-primary)]">
                      Get AttendX App
                    </h2>
                    <p className="text-xs text-[var(--text-secondary)]">
                      Fast Home Screen launch &amp; auto updates
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActionSheetOpen(false)}
                  aria-label="Close install dialog"
                  className="rounded-lg p-1.5 text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-2.5">
                {hostedHttpsUrl && !isSecureContext ? (
                  <a
                    href={hostedHttpsUrl}
                    className="attendx-pill-cta flex w-full items-center justify-center gap-2 py-2.5 text-xs font-bold"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Install App Now</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
                  <button
                    type="button"
                    onClick={() => {
                      void navigator
                        .share({
                          title: 'AttendX',
                          url: window.location.origin,
                        })
                        .then(() => setActionSheetOpen(false))
                        .catch(() => { });
                    }}
                    className="attendx-pill-cta flex w-full items-center justify-center gap-2 py-2.5 text-xs font-bold"
                  >
                    <Share className="h-4 w-4" aria-hidden="true" />
                    <span>Add to Home Screen</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      void promptInstall().finally(() => setActionSheetOpen(false));
                    }}
                    className="attendx-pill-cta flex w-full items-center justify-center gap-2 py-2.5 text-xs font-bold"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>Install Shortcut</span>
                  </button>
                )}
              </div>

              <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-[var(--status-safe)]">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Instant setup • No Play Store required</span>
              </div>
            </div>
          </div>,
          document.body
        )
        : null}
    </>
  );
}
