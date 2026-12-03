export default function AccountOrderDetailLoading() {
  return (
    <div className="mx-auto w-full max-w-[1180px] min-w-0 space-y-4 md:space-y-5">
      <div className="h-6 w-36 animate-pulse rounded bg-[#E4E9E6]" />

      <div className="grid w-full grid-cols-1 gap-4 md:gap-5 lg:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)] lg:items-start lg:gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] xl:gap-7">
        {/* Left Tracking Skeleton */}
        <div className="min-w-0 w-full overflow-hidden rounded-[20px] border border-[#E6EAF0] bg-white shadow-[0_12px_32px_-14px_rgba(15,23,42,0.08),0_2px_8px_-4px_rgba(15,23,42,0.04)] md:rounded-[24px]">
          <div className="flex items-center justify-between gap-3 px-4 py-4 md:px-6 md:py-5">
            <div className="flex items-center gap-3 md:gap-3.5">
              <div className="h-12 w-12 animate-pulse rounded-xl bg-[#EDF0F5] md:h-14 md:w-14 md:rounded-2xl xl:h-16 xl:w-16" />
              <div className="space-y-2">
                <div className="h-5 w-36 animate-pulse rounded bg-[#EDF0F5]" />
                <div className="h-4 w-28 animate-pulse rounded bg-[#F1F4F8]" />
              </div>
            </div>
            <div className="h-7 w-22 animate-pulse rounded-full bg-[#E3F5EA]" />
          </div>

          <div className="h-10 w-full animate-pulse bg-[#F4F6F9]" />

          <div className="grid grid-cols-4 gap-3 px-4 py-5 md:px-6 md:py-6">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="flex flex-col items-center gap-2">
                <div className="h-9 w-9 animate-pulse rounded-full bg-[#EDF0F5] md:h-10 md:w-10" />
                <div className="h-3 w-12 animate-pulse rounded bg-[#EDF0F5]" />
              </div>
            ))}
          </div>

          <div className="space-y-4 px-4 pb-5 md:space-y-5 md:px-6 md:pb-6">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="flex gap-3.5 md:gap-4">
                <div className="h-9 w-9 shrink-0 animate-pulse rounded-[11px] bg-[#E7F5EC] md:h-10 md:w-10" />
                <div className="flex-1 space-y-2 pt-0.5">
                  <div className="h-4 w-36 animate-pulse rounded bg-[#EDF0F5]" />
                  <div className="h-3.5 w-44 animate-pulse rounded bg-[#F1F4F8]" />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Order Details Skeleton */}
        <div className="min-w-0 w-full space-y-4 rounded-[20px] border border-[#E6EAF0] bg-white p-4 shadow-[0_12px_32px_-14px_rgba(15,23,42,0.08),0_2px_8px_-4px_rgba(15,23,42,0.04)] md:space-y-5 md:rounded-[24px] md:p-5">
          <div className="flex items-center justify-between border-b border-[#EDF0F5] pb-3.5 md:pb-4">
            <div className="h-5 w-28 animate-pulse rounded bg-[#EDF0F5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#F1F4F8]" />
          </div>
          <div className="flex items-center gap-3 border-b border-[#EDF0F5] pb-3.5 md:pb-4">
            <div className="h-12 w-12 animate-pulse rounded-xl bg-[#EDF0F5]" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-3/4 animate-pulse rounded bg-[#EDF0F5]" />
              <div className="h-3.5 w-1/2 animate-pulse rounded bg-[#F1F4F8]" />
            </div>
          </div>
          <div className="space-y-4 md:space-y-5">
            <div className="h-28 w-full animate-pulse rounded-2xl bg-[#F8FAFC]" />
            <div className="h-36 w-full animate-pulse rounded-2xl bg-[#F8FAFC]" />
          </div>
        </div>
      </div>
    </div>
  );
}
