"use client";

/*
 The homepage (ASCII redesign). The night Earth turns behind everything, drawn
 in dots (AsciiOrbit); over it the page is set in monospace, with dashed
 frames, + corners and a typed headline. The hero and the last call to sign
 up let the backdrop through; the sections between sit on a veil that dims it.

 Scrolling moves things: the backdrop leans in toward the sunrise and the
 hero falls behind and fades (useScrollFx), headings decode out of noise as
 they arrive (Scramble), cards wipe in (Reveal), a band of outlined words
 slides across, a meter in the bar fills, and the wordmark at the end lights
 up a column at a time. None of it runs with reduced motion.

 Everything renders on the server and reads without JavaScript. Phones get a
 stacked layout, full-width buttons and a slower, cropped backdrop.
*/

import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Logo } from "@/components/ui/Logo";
import { detectClientPlatform } from "@/lib/github-releases";
import { AsciiOrbit } from "./AsciiOrbit";
import { DownloadSection } from "./DownloadSection";
import { LiveOnlineCount } from "./LiveOnlineCount";
import { FOOTER_COLUMNS, MARKETING_LINKS } from "./MarketingLayout";

const AUDIENCES = ["friends", "team", "raid crew", "study group", "community", "people"];
const PROMISES = ["Free forever", "No ads or trackers", "No phone number"];
const DOWNLOAD_LABELS: Record<string, string> = {
  windows: "Download for Windows",
  macos: "Download for Mac",
  linux: "Download for Linux",
};
const DOCS_URL = "https://docs.disband.dev/docs/bots/";

const FEATURES: { tag: string; title: string; body: string }[] = [
  { tag: "#", title: "Spaces and channels", body: "Text, voice, stage and forum channels, sorted into categories, with roles and per-channel permissions." },
  { tag: "))", title: "Voice, video and screen share", body: "Drop into a voice channel or call a friend. Share your screen in up to 4K on Aero." },
  { tag: "@", title: "DMs and group chats", body: "Private conversations with replies, reactions, polls, GIFs and files up to 500 MB." },
  { tag: "?", title: "Forums", body: "Give questions and ideas their own titled posts with tags, so nothing gets buried in a busy channel." },
  { tag: "*", title: "Favourites and saved messages", body: "Star the channels and chats you live in, and save messages to come back to, with reminders on Lite and Aero." },
  { tag: "0x", title: "Private by design", body: "No ads, no trackers in chat, two-factor sign-in with passkeys, and moderation tools for every space." },
];

const BOT_POINTS = [
  "Slash commands, buttons and rich embeds",
  "Reactions, forum posts and moderation tools",
  "Live events with no websocket to babysit",
  "Libraries for JavaScript and Python",
];

const CHAT: [string, string, string][] = [
  ["nova", "#e0669a", "anyone up for the raid tonight?"],
  ["kai", "#3aa8c1", "in. give me five minutes"],
  ["mira", "#b79cf0", "bringing snacks and bad strategy"],
];

const AMBER = "text-[#faae40]";
const MUTED = "text-[#8f9bb3]";
const BTN =
  "inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap px-5 text-[14px] font-bold transition-colors duration-200";
const BTN_SOLID = `${BTN} bg-[#f2f5fb] text-[#04060c] hover:bg-white`;
const BTN_LINE = `${BTN} border border-dashed border-white/30 bg-[#04060c]/60 text-white hover:border-[#faae40] hover:text-[#faae40]`;

export function MarketingHomeAscii() {
  const backdrop = useRef<HTMLDivElement | null>(null);
  const hero = useRef<HTMLDivElement | null>(null);
  useSmoothWheel();
  useScrollFx(backdrop, hero);

  return (
    <div className="marketing-home ascii-home relative isolate min-h-screen overflow-x-clip bg-[#04060c] font-mono text-[#c9d2e3]">
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-0 h-[100lvh] overflow-hidden bg-[#04060c]">
        <div ref={backdrop} className="h-full w-full origin-[88%_78%] will-change-transform">
          <AsciiOrbit className="h-full w-full" />
        </div>
        <div className="ascii-scanlines absolute inset-0" />
      </div>

      <div className="relative z-10">
        <HomeNav />
        <main>
          <Hero content={hero} />

          <div className="ascii-veil">
            <Section id="features" n="01" label="what's inside" title="Everything a group chat needs" sub="From two friends to a few thousand members, without the clutter.">
              <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {FEATURES.map((f, i) => (
                  <Reveal key={f.title} delay={(i % 3) * 80}>
                    <Box className="group h-full p-6 transition-colors duration-300 hover:border-[#faae40]/60">
                      <p className="flex items-center justify-between text-[12px]">
                        <span className="text-[#5c6578]">{String(i + 1).padStart(2, "0")}</span>
                        <span className={`${AMBER} transition-transform duration-300 group-hover:-translate-y-0.5`}>[ {f.tag} ]</span>
                      </p>
                      <h3 className="mt-5 text-[16px] font-bold text-white">{f.title}</h3>
                      <p className={`mt-2 text-[14px] leading-[1.7] ${MUTED}`}>{f.body}</p>
                    </Box>
                  </Reveal>
                ))}
              </div>
            </Section>

            <Marquee />

            <section className="px-5 py-20 sm:px-8 sm:py-24">
              <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-14">
                <Reveal className="min-w-0">
                  <Label n="02">for developers</Label>
                  <h2 className="mt-3 text-[26px] font-bold leading-tight tracking-[-0.03em] text-white sm:text-[34px]">
                    <Scramble text="Build the bot your space has been missing" />
                  </h2>
                  <p className={`mt-4 text-[14px] leading-[1.75] ${MUTED}`}>
                    A small HTTP API and two tidy libraries. Your bot runs wherever you like; Disband hands it messages,
                    reactions, members and commands, and spaces choose exactly what it may do.
                  </p>
                  <ul className="mt-5 space-y-2.5 text-[14px]">
                    {BOT_POINTS.map((p) => (
                      <li key={p} className="flex gap-3">
                        <span aria-hidden className={AMBER}>+</span>
                        {p}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-8 flex flex-wrap gap-3">
                    <Link href="/developers/applications" className={`${BTN_SOLID} flex-1 sm:flex-none`}>Developer portal</Link>
                    <a href={DOCS_URL} target="_blank" rel="noreferrer" className={`${BTN_LINE} flex-1 sm:flex-none`}>Read the docs</a>
                  </div>
                </Reveal>
                <Reveal className="min-w-0" delay={120}>
                  <CodeCard />
                </Reveal>
              </div>
            </section>

            <section className="px-5 py-10 sm:px-8">
              <Reveal>
                <Box className="mx-auto flex max-w-6xl flex-col items-start gap-7 !border-[#faae40]/45 p-7 sm:p-10 lg:flex-row lg:items-center">
                  <div className="max-w-2xl">
                    <Label n="03">disband aero</Label>
                    <h2 className="mt-3 text-[24px] font-bold leading-tight tracking-[-0.03em] text-white sm:text-[32px]">
                      <Scramble text="More of everything, for the price of a coffee" />
                    </h2>
                    <p className={`mt-3 text-[14px] leading-[1.75] ${MUTED}`}>
                      500 MB uploads, 2K streams, animated profiles, your own accent colour, chat wallpapers and message
                      reminders. Lite starts at $2.99 a month.
                    </p>
                  </div>
                  <Link href="/login" className={`${BTN_SOLID} w-full shrink-0 sm:w-auto lg:ml-auto`}>See the plans <span aria-hidden>-&gt;</span></Link>
                </Box>
              </Reveal>
            </section>

            <DownloadSection />
            <div className="h-40 sm:h-56" />
          </div>

          <section className="px-5 pb-[38svh] pt-6 text-center sm:px-8">
            <DotWordmark />
            <Reveal>
              <div className="mx-auto max-w-2xl bg-[radial-gradient(closest-side,rgba(4,6,12,0.82),transparent)] px-2 py-10">
                <p className={`text-[12px] uppercase tracking-[0.18em] ${AMBER}`}>&gt; ready when you are</p>
                <h2 className="mt-4 text-[28px] font-bold leading-tight tracking-[-0.03em] text-white [text-wrap:balance] sm:text-[40px]">
                  <Scramble text="Start talking in about a minute" />
                </h2>
                <p className={`mt-3 text-[14px] ${MUTED}`}>No ads. No phone number. Just your people.</p>
                <Link href="/login" className={`${BTN_SOLID} mt-8 w-full sm:w-auto`}>Create an account <span aria-hidden>-&gt;</span></Link>
              </div>
            </Reveal>
          </section>
        </main>
        <HomeFooter />
      </div>
    </div>
  );
}

function HomeNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [read, setRead] = useState(0);

  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setScrolled(window.scrollY > 16);
      setRead(max > 0 ? Math.min(100, Math.round((window.scrollY / max) * 100)) : 0);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 border-b border-dashed pt-[env(safe-area-inset-top)] transition-colors duration-300 ${
        scrolled || open ? "border-white/15 bg-[#04060c]/90 backdrop-blur-md" : "border-transparent"
      }`}
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-5 sm:px-8">
        <Link href="/home" className="flex items-center gap-2.5 text-[15px] font-bold text-white">
          <Logo size={26} className="h-[26px] w-[26px]" priority />
          disband
        </Link>
        <nav aria-label="Marketing" className="hidden items-center gap-6 text-[13px] md:flex">
          {MARKETING_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className={`${MUTED} transition-colors hover:text-white`}>
              {l.label.toLowerCase()}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-4 text-[13px]">
          <span aria-hidden className="hidden tabular-nums text-[#5c6578] lg:block">
            [<span className={AMBER}>{"#".repeat(Math.round(read / 10))}</span>
            {"-".repeat(10 - Math.round(read / 10))}] {String(read).padStart(3, "0")}%
          </span>
          <Link href="/login" className={`hidden ${MUTED} transition-colors hover:text-white sm:block`}>log in</Link>
          <Link href="/app" className="flex h-9 items-center bg-[#f2f5fb] px-3.5 font-bold text-[#04060c] transition-colors hover:bg-white">
            Open Disband
          </Link>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="home-mobile-nav"
            className="-mr-2 flex h-11 items-center px-2 text-white md:hidden"
          >
            [ {open ? "close" : "menu"} ]
          </button>
        </div>
      </div>
      <span
        aria-hidden
        className="absolute -bottom-px left-0 h-px w-full origin-left bg-[#faae40] transition-transform duration-150 ease-out"
        style={{ transform: `scaleX(${read / 100})` }}
      />
      <nav id="home-mobile-nav" aria-label="Marketing mobile" hidden={!open} className="border-t border-dashed border-white/15 px-5 pb-4 md:hidden">
        {[...MARKETING_LINKS, { href: "/login", label: "Log in" }].map((l) => (
          <Link
            key={l.href}
            href={l.href}
            onClick={() => setOpen(false)}
            className="flex h-12 items-center justify-between border-b border-dashed border-white/10 text-[15px] text-white"
          >
            {l.label.toLowerCase()}
            <span aria-hidden className={AMBER}>-&gt;</span>
          </Link>
        ))}
      </nav>
    </header>
  );
}

function Hero({ content }: { content: RefObject<HTMLDivElement | null> }) {
  // "Download" on the server and the first render, so hydration matches;
  // the visitor's platform straight after.
  const [download, setDownload] = useState("Download");
  useEffect(() => {
    // Phones and tablets first: Android reports Linux and an iPad a Mac.
    const touchMac = navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;
    if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || touchMac) setDownload("Get the app");
    else setDownload(DOWNLOAD_LABELS[detectClientPlatform()] ?? "Download");
  }, []);

  return (
    <section className="relative px-5 pb-24 pt-[clamp(96px,12svh,150px)] sm:px-8 lg:min-h-[100svh]">
      <div ref={content} className="mx-auto grid max-w-6xl items-start gap-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,430px)] lg:gap-10">
        <div className="relative text-center motion-safe:animate-[marketing-fade-up_0.9s_cubic-bezier(0.22,1,0.36,1)_both] lg:text-left">
          <div aria-hidden className="absolute -inset-x-10 -inset-y-12 -z-10 bg-[radial-gradient(closest-side,rgba(4,6,12,0.72),transparent)]" />
          <p className="inline-flex items-center gap-2.5 border border-dashed border-white/25 bg-[#04060c]/60 px-3 py-1.5 text-[12px] tabular-nums text-[#b8cdee]">
            <span className="relative flex h-2 w-2" aria-hidden>
              <span className="absolute inline-flex h-full w-full rounded-full bg-[#4ade80] opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#4ade80]" />
            </span>
            <LiveOnlineCount />
          </p>

          <h1 className="mt-7 text-[clamp(38px,10.5vw,72px)] font-bold leading-[1.04] tracking-[-0.04em] text-white">
            <span className="block lg:inline"><Scramble text="A place" onMount /> </span>
            <span className="block lg:inline"><Scramble text="for your" onMount /></span>
            <span className={`block ${AMBER} [text-shadow:0_0_34px_rgba(250,174,64,0.5)]`}>
              <span className="sr-only">people</span>
              <TypedWord words={AUDIENCES} />
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-[54ch] text-[14px] leading-[1.75] text-[#c9d2e3] sm:text-[15px] lg:mx-0">
            Free chat, voice and video for the people you care about. Spaces, forums, DMs and calls on every device,
            with no ads and no phone number.
          </p>

          <div className="mt-8 flex flex-wrap justify-center gap-3 lg:justify-start">
            <Link href="/login" className={`${BTN_SOLID} group flex-1 sm:flex-none`}>
              Open Disband <span aria-hidden className="transition-transform duration-200 group-hover:translate-x-0.5">-&gt;</span>
            </Link>
            <a href="#download" className={`${BTN_LINE} flex-1 sm:flex-none`}>{download}</a>
          </div>

          <ul className={`mt-7 flex flex-wrap justify-center gap-x-6 gap-y-2 text-[13px] ${MUTED} lg:justify-start`}>
            {PROMISES.map((p) => (
              <li key={p} className="flex gap-2">
                <span aria-hidden className={AMBER}>+</span>
                {p}
              </li>
            ))}
          </ul>
        </div>

        <div className="mx-auto w-full max-w-[430px] motion-safe:animate-[marketing-fade-up_0.9s_cubic-bezier(0.22,1,0.36,1)_0.2s_both] lg:mt-10">
          <ChatMock />
        </div>
      </div>
      <p aria-hidden className="absolute inset-x-0 bottom-7 hidden text-center text-[11px] uppercase tracking-[0.3em] text-[#8f9bb3] lg:block">
        <span className="inline-block motion-safe:animate-bounce">v</span> scroll
      </p>
    </section>
  );
}

/**
 * The headline's last word, typed out, held, deleted and replaced, with a
 * block cursor. It sits on a line of its own, so nothing moves as it changes.
 * The first word, whole, on the server and with reduced motion.
 */
function TypedWord({ words }: { words: string[] }) {
  const [text, setText] = useState(words[0]);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let word = 0;
    let length = words[0].length;
    let deleting = true;
    let timer = 0;
    const step = () => {
      if (deleting) {
        length--;
        if (length === 0) {
          deleting = false;
          word = (word + 1) % words.length;
        }
      } else {
        length++;
      }
      setText(words[word].slice(0, length));
      const whole = !deleting && length === words[word].length;
      if (whole) deleting = true;
      timer = window.setTimeout(step, whole ? 1900 : deleting ? 40 : 80);
    };
    timer = window.setTimeout(step, 2200);
    return () => window.clearTimeout(timer);
  }, [words]);

  return (
    <span aria-hidden className="whitespace-nowrap">
      {text}
      <span className="ml-[0.06em] inline-block h-[0.82em] w-[0.5em] translate-y-[0.06em] bg-current motion-safe:animate-[ascii-blink_1.1s_steps(1)_infinite]" />
    </span>
  );
}

/** A dashed frame with a + on each corner. */
function Box({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`relative border border-dashed border-white/[0.17] bg-[#060912]/85 ${className}`}>
      {["-left-1 -top-[9px]", "-right-1 -top-[9px]", "-bottom-[9px] -left-1", "-bottom-[9px] -right-1"].map((corner) => (
        <span key={corner} aria-hidden className={`pointer-events-none absolute ${corner} select-none text-[13px] leading-[18px] text-[#6f7a92]`}>
          +
        </span>
      ))}
      {children}
    </div>
  );
}

function Label({ n, children }: { n: string; children: ReactNode }) {
  return (
    <p className={`text-[12px] uppercase tracking-[0.18em] ${AMBER}`}>
      <span className="text-[#5c6578]">{`// ${n} `}</span>
      {typeof children === "string" ? <Scramble text={children} /> : children}
    </p>
  );
}

function Section({ id, n, label, title, sub, children }: { id: string; n: string; label: string; title: string; sub: string; children: ReactNode }) {
  return (
    <section id={id} className="px-5 pb-20 pt-28 sm:px-8 sm:pb-24 sm:pt-36">
      <div className="mx-auto max-w-6xl">
        <Reveal>
          <Label n={n}>{label}</Label>
          <h2 className="mt-3 text-[28px] font-bold leading-tight tracking-[-0.03em] text-white sm:text-[40px]"><Scramble text={title} /></h2>
          <p className={`mt-3 max-w-2xl text-[14px] leading-[1.75] sm:text-[15px] ${MUTED}`}>{sub}</p>
        </Reveal>
        {children}
      </div>
    </section>
  );
}

/** A channel as a terminal would show it: the messages type themselves in, then start again. */
function ChatMock() {
  // Whole messages shown, and letters of the next: all of it on the server
  // and with reduced motion. Hidden lines keep their room, so nothing moves.
  const [shown, setShown] = useState(CHAT.length);
  const [typed, setTyped] = useState(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let message = CHAT.length;
    let letters = 0;
    let timer = 0;
    const step = () => {
      if (message >= CHAT.length) message = letters = 0;
      else if (letters < CHAT[message][2].length) letters += 2;
      else {
        message++;
        letters = 0;
      }
      setShown(message);
      setTyped(letters);
      timer = window.setTimeout(step, message >= CHAT.length ? 6000 : letters === 0 ? 700 : 45);
    };
    timer = window.setTimeout(step, 3500);
    return () => window.clearTimeout(timer);
  }, []);

  const typing = CHAT[shown]?.[0];

  return (
    <Box className="text-left text-[13px] leading-[1.6] shadow-[0_0_60px_-20px_rgba(250,174,64,0.35)]">
      <p className="flex items-center gap-2 border-b border-dashed border-white/[0.17] px-4 py-2.5 text-white">
        <span className={AMBER}>#</span> lounge
        <span className="ml-auto text-[11px] uppercase tracking-[0.14em] text-[#4ade80]">)) 3 talking</span>
      </p>
      <div className="space-y-2.5 px-4 py-4">
        {CHAT.map(([name, color, message], i) => (
          <p key={name} className={`flex gap-3 ${i > shown || (i === shown && typed === 0) ? "invisible" : ""}`}>
            <span className="w-[4ch] shrink-0 font-bold" style={{ color }}>{name}</span>
            <span className="min-w-0 text-[#dfe5f1]">
              {i === shown ? (
                <>
                  {message.slice(0, typed)}
                  <span className="invisible">{message.slice(typed)}</span>
                </>
              ) : (
                message
              )}
              {i === 0 && <span className={`mt-1 block text-[12px] ${MUTED} ${shown > 1 ? "" : "invisible"}`}>[ +1 12 ] [ &lt;3 8 ] [ o_o 3 ]</span>}
            </span>
          </p>
        ))}
        <p className={`flex items-center gap-1.5 pt-1 text-[12px] ${MUTED} ${typing ? "" : "invisible"}`}>
          {typing ?? "kai"} is typing
          {[0, 160, 320].map((d) => (
            <span key={d} aria-hidden className="motion-safe:animate-[typing-dot_1.2s_ease-in-out_infinite]" style={{ animationDelay: `${d}ms` }}>.</span>
          ))}
        </p>
      </div>
      <p className="flex items-center gap-2 border-t border-dashed border-white/[0.17] px-4 py-2.5 text-[#5c6578]">
        <span className={AMBER}>&gt;</span> message #lounge
        <span aria-hidden className="h-[1.05em] w-[0.55em] bg-[#faae40] motion-safe:animate-[ascii-blink_1.1s_steps(1)_infinite]" />
      </p>
    </Box>
  );
}

/** A bot in a dozen lines, for the developers section. */
function CodeCard() {
  const k = "text-[#ff9d6b]";
  const s = "text-[#a5d6ff]";
  const f = "text-[#ffd68a]";
  return (
    <Box>
      <p className="border-b border-dashed border-white/[0.17] px-4 py-2.5 text-[12px] text-[#8f9bb3]">
        <span className={AMBER}>$</span> cat bot.js
      </p>
      <pre className="overflow-x-auto p-5 text-[12.5px] leading-[1.8] text-[#e6edf3]">
        <code>
          <span className={k}>import</span> {"{ Client }"} <span className={k}>from</span> <span className={s}>&quot;@disband/bot&quot;</span>;{"\n\n"}
          <span className={k}>const</span> client = <span className={k}>new</span> <span className={f}>Client</span>({"{"}{"\n"}
          {"  token: process.env.DISBAND_BOT_TOKEN,"}{"\n"}
          {"});"}{"\n\n"}
          client.<span className={f}>on</span>(<span className={s}>&quot;messageCreate&quot;</span>, <span className={k}>async</span> (message) =&gt; {"{"}{"\n"}
          {"  "}<span className={k}>if</span> (message.content === <span className={s}>&quot;!ping&quot;</span>) {"{"}{"\n"}
          {"    "}<span className={k}>await</span> client.<span className={f}>sendTyping</span>(message.channelId);{"\n"}
          {"    "}<span className={k}>await</span> message.<span className={f}>reply</span>(<span className={s}>&quot;pong&quot;</span>);{"\n"}
          {"  }"}{"\n"}
          {"});"}{"\n\n"}
          <span className="text-[#5c6578]">{"// Slash commands, buttons, forums, reactions…"}</span>{"\n"}
          <span className={k}>await</span> client.<span className={f}>connect</span>();
        </code>
      </pre>
    </Box>
  );
}

function HomeFooter() {
  return (
    <footer className="border-t border-dashed border-white/15 bg-[#04060c]/90 px-5 pb-[max(2rem,env(safe-area-inset-bottom))] pt-14 text-[13px] sm:px-8">
      <div className="mx-auto grid max-w-6xl gap-10 md:grid-cols-[1.4fr_repeat(3,1fr)]">
        <div className="max-w-xs">
          <p className="flex items-center gap-2.5 text-[15px] font-bold text-white">
            <Logo size={26} className="h-[26px] w-[26px]" />
            disband
          </p>
          <p className={`mt-3 leading-[1.7] ${MUTED}`}>Chat, voice, and communities — built for privacy.</p>
        </div>
        <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:contents">
          {FOOTER_COLUMNS.map((col) => (
            <nav key={col.title} aria-label={col.title}>
              <p className={`text-[11px] uppercase tracking-[0.18em] ${AMBER}`}>{`// ${col.title}`}</p>
              <ul className="mt-3">
                {col.links.map(([label, href]) => (
                  <li key={href}>
                    <Link href={href} className={`flex min-h-9 items-center ${MUTED} transition-colors hover:text-white`}>{label}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>
      </div>
      <div className="mx-auto mt-12 flex max-w-6xl flex-col gap-2 border-t border-dashed border-white/10 pt-6 text-[11px] text-[#6f7a92] sm:flex-row sm:justify-between">
        <p>© {new Date().getFullYear()} Genysis IQ LLC. All rights reserved.</p>
        <p>
          Backdrop: “edge orbit” from{" "}
          <a href="https://ascii.rest/edge-orbit/" target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-white">ascii.rest</a>, MIT.
        </p>
      </div>
    </footer>
  );
}

/**
 * Whether an element has scrolled into view yet. "static" until JavaScript
 * runs, with reduced motion, and for anything that starts on screen, so the
 * page reads fine without it; only what starts below the fold waits to arrive.
 */
function useArrive<T extends Element>() {
  const ref = useRef<T | null>(null);
  const [state, setState] = useState<"static" | "waiting" | "shown">("static");

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.92) return;
    setState("waiting");
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setState("shown");
        io.disconnect();
      },
      { rootMargin: "0px 0px -8% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return [ref, state] as const;
}

/** Wipes its content in from the top as it scrolls into view, rising and fading up as it comes. */
function Reveal({ children, delay = 0, className = "" }: { children: ReactNode; delay?: number; className?: string }) {
  const [ref, state] = useArrive<HTMLDivElement>();
  // The clip reaches 12px past the box, so the + on a frame's corners isn't cut off.
  return (
    <div
      ref={ref}
      style={state === "shown" ? { transitionDelay: `${delay}ms` } : undefined}
      className={`${className} h-full ${
        state === "waiting"
          ? "translate-y-8 opacity-0 [clip-path:inset(-12px_-12px_100%_-12px)]"
          : state === "shown"
            ? "translate-y-0 opacity-100 [clip-path:inset(-12px)] transition-[opacity,translate,clip-path] duration-[900ms] ease-[cubic-bezier(0.16,1,0.3,1)]"
            : ""
      }`}
    >
      {children}
    </div>
  );
}

const GLYPHS = "#%&$@*+=<>01";

/**
 * Text that decodes out of noise, left to right: on arrival, or as soon as
 * the page loads with `onMount`. Every stand-in is as wide as the letter it
 * covers and spaces stay put, so the line never rewraps while it runs.
 */
function Scramble({ text, onMount = false }: { text: string; onMount?: boolean }) {
  const ref = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const play = () => {
      const start = performance.now();
      const length = 380 + text.length * 24;
      let drawn = -1;
      const frame = (now: number) => {
        const settled = Math.floor(((now - start) / length) * text.length);
        if (settled >= text.length) {
          el.textContent = text;
          return;
        }
        raf = requestAnimationFrame(frame);
        const beat = Math.floor((now - start) / 45);
        if (beat === drawn) return;
        drawn = beat;
        let out = text.slice(0, settled);
        for (let i = settled; i < text.length; i++) out += text[i] === " " ? " " : GLYPHS[(Math.random() * GLYPHS.length) | 0];
        el.textContent = out;
      };
      raf = requestAnimationFrame(frame);
    };
    const io: IntersectionObserver | null = onMount
      ? null
      : new IntersectionObserver(
          ([entry]) => {
            if (!entry.isIntersecting) return;
            play();
            io?.disconnect();
          },
          { rootMargin: "0px 0px -10% 0px" },
        );
    if (io) io.observe(el);
    else play();
    return () => {
      io?.disconnect();
      cancelAnimationFrame(raf);
      el.textContent = text;
    };
  }, [text, onMount]);

  return <span ref={ref}>{text}</span>;
}

/** Two lines of outlined words that slide past each other as the page scrolls (useScrollFx moves them). */
function Marquee() {
  const line = "text-[clamp(44px,9vw,112px)] whitespace-nowrap font-bold uppercase leading-[1.05] tracking-[-0.04em] will-change-transform";
  return (
    <div aria-hidden className="select-none overflow-hidden border-y border-dashed border-white/10 py-5 sm:py-7">
      <p data-drift="0.4" className={`ascii-outline ${line}`}>
        {"spaces // voice // video // forums // dms // bots // ".repeat(4)}
      </p>
      <p data-drift="-0.4" className={`-ml-[150vw] text-white/[0.09] ${line}`}>
        {"free forever // no ads // no trackers // no phone number // ".repeat(4)}
      </p>
    </div>
  );
}

const DOT_FONT: Record<string, string[]> = {
  D: ["####.", "#...#", "#...#", "#...#", "#...#", "#...#", "####."],
  I: ["###", ".#.", ".#.", ".#.", ".#.", ".#.", "###"],
  S: [".####", "#....", "#....", ".###.", "....#", "....#", "####."],
  B: ["####.", "#...#", "#...#", "####.", "#...#", "#...#", "####."],
  A: [".###.", "#...#", "#...#", "#####", "#...#", "#...#", "#...#"],
  N: ["#...#", "##..#", "#.#.#", "#.#.#", "#..##", "#...#", "#...#"],
};
const WORDMARK = Array.from({ length: 7 }, (_, row) => [..."DISBAND"].map((c) => DOT_FONT[c][row]).join("."));

/** DISBAND in the backdrop's own dots, lighting up a column at a time as it scrolls into view. */
function DotWordmark() {
  const [ref, state] = useArrive<HTMLDivElement>();
  return (
    <div ref={ref} data-lit={state !== "waiting"} className="ascii-wordmark mx-auto mb-4 w-full max-w-3xl">
      <svg viewBox={`0 0 ${WORDMARK[0].length} 7`} role="img" aria-label="Disband" className="w-full overflow-visible">
        {WORDMARK.flatMap((row, y) =>
          [...row].map((c, x) =>
            c === "#" ? (
              <circle key={`${x}-${y}`} cx={x + 0.5} cy={y + 0.5} r={0.4} fill="#faae40" style={{ "--x": x } as CSSProperties} />
            ) : (
              <circle key={`${x}-${y}`} cx={x + 0.5} cy={y + 0.5} r={0.08} fill="#2b4479" data-off />
            ),
          ),
        )}
      </svg>
    </div>
  );
}

/**
 * What scrolling moves, written straight onto the elements once a frame:
 * the backdrop leans in toward the sunrise over the first screen, the hero
 * falls behind and fades (on wide screens, where it fits in one screen; on a
 * phone there is still more of it to read), and anything with `data-drift`
 * slides sideways by that much of its distance up the screen.
 */
function useScrollFx(backdrop: RefObject<HTMLDivElement | null>, hero: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const wide = window.matchMedia("(min-width: 1024px)");
    const drifters = Array.from(document.querySelectorAll<HTMLElement>("[data-drift]"));
    let raf = 0;
    const apply = () => {
      raf = 0;
      const vh = window.innerHeight;
      const p = Math.min(1, window.scrollY / vh);
      if (backdrop.current) backdrop.current.style.transform = `translate3d(0,${(-2.5 * p).toFixed(2)}%,0) scale(${(1 + 0.14 * p).toFixed(4)})`;
      if (hero.current) {
        hero.current.style.transform = wide.matches ? `translate3d(0,${(110 * p).toFixed(1)}px,0)` : "";
        hero.current.style.opacity = wide.matches ? Math.max(0, 1 - 1.6 * p).toFixed(3) : "";
      }
      for (const el of drifters) {
        const box = el.parentElement?.getBoundingClientRect();
        if (!box || box.bottom < 0 || box.top > vh) continue;
        el.style.transform = `translate3d(${((box.top - vh) * Number(el.dataset.drift)).toFixed(1)}px,0,0)`;
      }
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(raf);
    };
  }, [backdrop, hero]);
}

/**
 * Eases the mouse wheel and trackpad: each notch moves a target, and the page
 * glides after it. Only where there is a wheel (a fine pointer) and motion is
 * welcome; touch, the keyboard, the scrollbar and in-page links scroll as the
 * browser has them, and the glide picks up from wherever they leave the page.
 */
function useSmoothWheel() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    let target = window.scrollY;
    let current = target;
    let raf = 0;

    const step = () => {
      current += (target - current) * 0.16;
      const done = Math.abs(target - current) < 0.5;
      if (done) current = target;
      window.scrollTo({ top: current, behavior: "instant" });
      raf = done ? 0 : requestAnimationFrame(step);
    };
    const onWheel = (e: WheelEvent) => {
      // Pinch-zoom arrives as a wheel with ctrl held; sideways belongs to whatever is under the pointer.
      if (e.ctrlKey || e.metaKey || e.defaultPrevented || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
      if (!raf) current = target = window.scrollY;
      const delta = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * window.innerHeight : e.deltaY;
      const max = document.documentElement.scrollHeight - window.innerHeight;
      target = Math.max(0, Math.min(max, target + delta));
      if (!raf) raf = requestAnimationFrame(step);
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", onWheel);
      cancelAnimationFrame(raf);
    };
  }, []);
}
