export default function AccountOrderDetailLoading() {
  return (
    <div className="min-w-0 space-y-4 sm:space-y-5">
      <div className="h-6 w-36 animate-pulse rounded bg-[#E4E9E6]" />

      <div className="grid w-full max-w-[1180px] grid-cols-1 gap-5 sm:gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:items-start xl:gap-6">
        {/* Left Tracking Skeleton */}
        <div className="min-w-0 w-full overflow-hidden rounded-[24px] border border-[#E6EAF0] bg-white shadow-[0_14px_38px_-12px_rgba(15,23,42,0.08)] sm:rounded-[28px]">
          <div className="flex items-center justify-between gap-4 px-4 py-5 sm:px-8 sm:py-6">
            <div className="flex items-center gap-3 sm:gap-4">
              <div className="h-[52px] w-[52px] animate-pulse rounded-xl bg-[#EDF0F5] sm:h-[68px] sm:w-[68px] sm:rounded-2xl" />
              <div className="space-y-2">
                <div className="h-5 w-40 animate-pulse rounded bg-[#EDF0F5]" />
                <div className="h-4 w-28 animate-pulse rounded bg-[#F1F4F8]" />
              </div>
            </div>
            <div className="h-7 w-24 animate-pulse rounded-full bg-[#E3F5EA]" />
          </div>

          <div className="h-11 w-full animate-pulse bg-[#F4F6F9]" />

          <div className="grid grid-cols-4 gap-3 px-4 py-7 sm:px-8">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className="flex flex-col items-center gap-2">
                <div className="h-9 w-9 animate-pulse rounded-full bg-[#EDF0F5] sm:h-10 sm:w-10" />
                <div className="h-3 w-12 animate-pulse rounded bg-[#EDF0F5]" />
              </div>
            ))}
          </div>

          <div className="space-y-6 px-4 pb-8 sm:px-8">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="flex gap-4">
                <div className="h-10 w-10 shrink-0 animate-pulse rounded-xl bg-[#E7F5EC]" />
                <div className="flex-1 space-y-2 pt-0.5">
                  <div className="h-4 w-36 animate-pulse rounded bg-[#EDF0F5]" />
                  <div className="h-3.5 w-44 animate-pulse rounded bg-[#F1F4F8]" />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right Order Details Skeleton */}
        <div className="min-w-0 w-full rounded-[24px] border border-[#E6EAF0] bg-white p-5 shadow-[0_10px_28px_-14px_rgba(15,23,42,0.06)] sm:rounded-[28px] sm:p-7 xl:p-6">
          <div className="flex items-center justify-between border-b border-[#EDF0F5] pb-4">
            <div className="h-5 w-28 animate-pulse rounded bg-[#EDF0F5]" />
            <div className="h-4 w-24 animate-pulse rounded bg-[#F1F4F8]" />
          </div>
          <div className="mt-4 flex items-center gap-3">
            <div className="h-12 w-12 animate-pulse rounded-xl bg-[#EDF0F5]" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-3/4 animate-pulse rounded bg-[#EDF0F5]" />
              <div className="h-3.5 w-1/2 animate-pulse rounded bg-[#F1F4F8]" />
            </div>
          </div>
          <div className="mt-6 space-y-4">
            <div className="h-28 w-full animate-pulse rounded-2xl bg-[#F8FAFC]" />
            <div className="h-36 w-full animate-pulse rounded-2xl bg-[#F8FAFC]" />
          </div>
        </div>
      </div>
    </div>
  );
}
