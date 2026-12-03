import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCustomer } from "@/lib/session";
import AccountNav from "@/components/AccountNav";

export const metadata: Metadata = {
  title: "My Account",
  robots: { index: false, follow: false },
};

export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const me = await getCustomer();
  if (!me) redirect("/login?next=/account");
  return (
    <div className="-mb-20 bg-[#f6f8f7] pb-20">
      <div className="mx-auto grid w-full max-w-[1480px] min-w-0 grid-cols-1 gap-5 px-4 py-6 sm:px-5 md:gap-6 md:py-8 lg:grid-cols-[216px_minmax(0,1fr)] lg:gap-6 lg:py-10 xl:grid-cols-[240px_minmax(0,1fr)] xl:gap-8 xl:px-8">
        <aside className="h-fit min-w-0 rounded-xl border border-line bg-white p-3 shadow-sm lg:sticky lg:top-24"><AccountNav /></aside>
        <div className="min-w-0 [animation:pageIn_.5s_cubic-bezier(.22,1,.36,1)_both]">{children}</div>
      </div>
    </div>
  );
}
