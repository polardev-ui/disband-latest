import type { Metadata } from "next";
import { Logo } from "@/components/ui/Logo";

const title = "Disband has shut down";
const description = "Disband was meant to be run by its community. The funding to keep it alive never came.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/" },
  openGraph: { type: "website", url: "/", siteName: "Disband", title, description, images: ["/logo-app.png"] },
  twitter: { card: "summary", title, description, images: ["/logo-app.png"] },
};

/** The announcement every request lands on once Disband closes (see lib/shutdown.ts). */
export default function ShutdownPage() {
  return (
    <main className="flex min-h-dvh flex-col justify-center bg-[#131417] px-6 py-16 sm:px-12">
      {/* The desktop app's window has no title bar of its own to drag it by. */}
      <div data-tauri-drag-region aria-hidden className="fixed inset-x-0 top-0 h-9" />
      <article className="mx-auto w-full max-w-[38rem]">
        <Logo size={80} className="-ml-2 h-20 w-20" />

        <h1 className="mt-2 text-balance text-[2.5rem] font-extrabold leading-[1.05] tracking-[-0.03em] text-white sm:text-6xl">
          Disband has shut down.
        </h1>

        <div className="mt-8 space-y-5 text-pretty text-[17px] leading-[1.65] text-[#b9bbc2]">
          <p className="text-[19px] leading-[1.55] text-white">
            We couldn&apos;t raise the money to keep it running.
          </p>
          <p>
            Disband was always meant to be run by its community: kept online by the people who
            used it. Plenty of you were here, talking every day. But the funding we
            received came nowhere near what it takes to keep a place that active alive.
          </p>
          <p>
            To everyone who chipped in, reported a bug, built a bot or just brought their
            friends along: thank you. You&apos;re the reason it lasted as long as it did.
          </p>
        </div>

        <p className="mt-6 text-[15px] text-[#8e9099]">The Disband team</p>

        <div className="mt-8">
          <a
            href="https://discord.gg/JXb5vKAFJR"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center rounded-lg bg-white px-5 text-[15px] font-semibold text-[#131417] transition-colors hover:bg-[#dcdde1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Join us on Discord
          </a>
        </div>
      </article>
    </main>
  );
}
