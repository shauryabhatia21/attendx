interface SkeletonCardProps {
  variant?: 'hero' | 'schedule' | 'subject' | 'history' | 'analytics' | 'bunk';
  count?: number;
}

export function SkeletonCard({ variant = 'subject', count = 1 }: SkeletonCardProps) {
  const items = Array.from({ length: count }, (_, idx) => idx);

  if (variant === 'hero') {
    return (
      <div
        className="grid grid-cols-1 gap-4 lg:grid-cols-12"
        aria-busy="true"
        aria-label="Loading attendance summary"
      >
        <div className="attendx-card min-h-[268px] p-5 sm:p-6 lg:col-span-8">
          <div className="flex items-center justify-between gap-2">
            <div className="skeleton-shimmer h-4 w-32" />
            <div className="skeleton-shimmer h-5 w-20 rounded-full" />
          </div>
          <div className="mt-4 flex items-center justify-between gap-4">
            <div className="space-y-2.5">
              <div className="skeleton-shimmer h-12 w-28 sm:h-14 sm:w-32" />
              <div className="skeleton-shimmer h-3.5 w-40" />
            </div>
            <div className="skeleton-shimmer h-24 w-24 shrink-0 rounded-full sm:h-28 sm:w-28" />
          </div>
          <div className="mt-5 grid grid-cols-3 gap-2.5 lg:hidden">
            <div className="skeleton-shimmer h-14 rounded-2xl" />
            <div className="skeleton-shimmer h-14 rounded-2xl" />
            <div className="skeleton-shimmer h-14 rounded-2xl" />
          </div>
          <div className="skeleton-shimmer mt-4 h-12 w-full rounded-2xl" />
        </div>

        <div className="hidden lg:col-span-4 lg:grid lg:grid-rows-3 lg:gap-3">
          <div className="attendx-card flex items-center gap-3.5 px-5 py-3.5">
            <div className="skeleton-shimmer h-10 w-10 shrink-0 rounded-xl" />
            <div className="space-y-2">
              <div className="skeleton-shimmer h-5 w-20" />
              <div className="skeleton-shimmer h-3 w-36" />
            </div>
          </div>
          <div className="attendx-card flex items-center gap-3.5 px-5 py-3.5">
            <div className="skeleton-shimmer h-10 w-10 shrink-0 rounded-xl" />
            <div className="space-y-2">
              <div className="skeleton-shimmer h-5 w-14" />
              <div className="skeleton-shimmer h-3 w-40" />
            </div>
          </div>
          <div className="attendx-card flex items-center justify-between gap-3 px-5 py-3.5">
            <div className="space-y-2">
              <div className="skeleton-shimmer h-3 w-24" />
              <div className="skeleton-shimmer h-4 w-32" />
            </div>
            <div className="skeleton-shimmer h-8 w-20 rounded-full" />
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'bunk') {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading safe bunk calculator">
        <div className="attendx-card space-y-4 p-4 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <div className="skeleton-shimmer h-5 w-48" />
              <div className="skeleton-shimmer h-3.5 w-64" />
            </div>
            <div className="skeleton-shimmer h-9 w-48 rounded-xl" />
          </div>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <div className="skeleton-shimmer h-16 rounded-xl" />
            <div className="skeleton-shimmer h-16 rounded-xl" />
            <div className="skeleton-shimmer h-16 rounded-xl" />
          </div>
          <div className="skeleton-shimmer h-20 w-full rounded-2xl" />
        </div>
        <div className="attendx-card space-y-4 p-4 sm:p-6">
          <div className="skeleton-shimmer h-6 w-52 rounded-full" />
          <div className="flex flex-wrap gap-2">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div key={idx} className="skeleton-shimmer h-8 w-24 rounded-full" />
            ))}
          </div>
          <div className="skeleton-shimmer h-28 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (variant === 'analytics') {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading analytics">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="attendx-card min-h-[250px] p-5 sm:p-6 lg:col-span-7">
            <div className="skeleton-shimmer h-5 w-40" />
            <div className="skeleton-shimmer mt-2 h-3 w-52" />
            <div className="mt-6 grid h-36 grid-cols-8 items-end gap-2">
              {[42, 68, 55, 84, 72, 90, 64, 78].map((h, i) => (
                <div
                  key={i}
                  className="skeleton-shimmer w-full rounded-full"
                  style={{ height: `${h}%` }}
                />
              ))}
            </div>
          </div>
          <div className="attendx-card flex min-h-[250px] items-center justify-center gap-6 p-5 sm:p-6 lg:col-span-5">
            <div className="skeleton-shimmer h-32 w-32 rounded-full" />
            <div className="space-y-3">
              <div className="skeleton-shimmer h-4 w-24" />
              <div className="skeleton-shimmer h-4 w-20" />
              <div className="skeleton-shimmer h-4 w-24" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (variant === 'schedule') {
    return (
      <div className="attendx-card space-y-3 p-5 sm:p-6" aria-busy="true" aria-label="Loading schedule">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
          <div className="space-y-1.5">
            <div className="skeleton-shimmer h-5 w-36" />
            <div className="skeleton-shimmer h-3 w-56" />
          </div>
          <div className="flex gap-2">
            <div className="skeleton-shimmer h-7 w-16 rounded-full" />
            <div className="skeleton-shimmer h-7 w-20 rounded-full" />
          </div>
        </div>
        {items.map((idx) => (
          <div
            key={idx}
            className="flex min-h-[68px] items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] px-3 py-3"
          >
            <div className="flex items-center gap-3">
              <div className="skeleton-shimmer h-8 w-1 rounded-full" />
              <div className="space-y-2">
                <div className="skeleton-shimmer h-4 w-36" />
                <div className="skeleton-shimmer h-3 w-28" />
              </div>
            </div>
            <div className="flex gap-1.5">
              <div className="skeleton-shimmer h-8 w-20 rounded-full" />
              <div className="skeleton-shimmer h-8 w-20 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === 'history') {
    return (
      <div className="space-y-2.5" aria-busy="true" aria-label="Loading attendance history">
        {items.map((idx) => (
          <div
            key={idx}
            className="flex min-h-[72px] items-center justify-between gap-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/35 p-3.5"
          >
            <div className="space-y-2">
              <div className="skeleton-shimmer h-4 w-44" />
              <div className="skeleton-shimmer h-3 w-32" />
            </div>
            <div className="flex gap-1.5">
              <div className="skeleton-shimmer h-7 w-16 rounded-full" />
              <div className="skeleton-shimmer h-7 w-16 rounded-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
      aria-busy="true"
      aria-label="Loading subjects"
    >
      {items.map((idx) => (
        <div key={idx} className="attendx-card min-h-[150px] space-y-4 p-5">
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1.5">
              <div className="skeleton-shimmer h-4 w-32" />
              <div className="skeleton-shimmer h-3 w-20" />
            </div>
            <div className="skeleton-shimmer h-7 w-12 rounded-lg" />
          </div>
          <div className="skeleton-shimmer h-2 w-full rounded-full" />
          <div className="skeleton-shimmer h-3.5 w-28" />
        </div>
      ))}
    </div>
  );
}
