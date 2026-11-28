"use client";

import { guildTagForeground, showGuildTagSpace, type GuildTag, type GuildTagIcon } from "@/lib/guild-tags";
import { useGuildTag } from "@/lib/guild-tag-store";
import { useI18n } from "@/contexts/I18nContext";

/*
 The pixel icons are 12x12 grids: '#' is full ink, '+' half ink for edges and
 shading, '.' empty. Drawn at 12px (or 24px) every art pixel lands on whole
 screen pixels, so edges stay hard; at the old 8x8-in-11px they smeared. The
 tag's foreground colour drives the ink, so one icon works on any tag colour.
*/
const PIXELS: Record<GuildTagIcon, readonly string[]> = {
  star: [
    ".....++.....",
    ".....##.....",
    "....+##+....",
    "....####....",
    "+##########+",
    ".+########+.",
    "..+######+..",
    "...######...",
    "..+######+..",
    "..###++###..",
    ".+##+..+##+.",
    ".##......##.",
  ],
  heart: [
    "............",
    ".+##+..+##+.",
    "+####++####+",
    "##.#########",
    "#.##########",
    "############",
    "+##########+",
    ".+########+.",
    "..+######+..",
    "...+####+...",
    "....+##+....",
    ".....++.....",
  ],
  bolt: [
    "......####..",
    ".....####...",
    "....####....",
    "...####.....",
    "..#########.",
    ".#########..",
    ".....####...",
    "....####....",
    "....###.....",
    "...###......",
    "...##.......",
    "..#.........",
  ],
  crown: [
    "............",
    "+....++....+",
    "#+..+##+..+#",
    "##+.####.+##",
    "###+####+###",
    "############",
    "############",
    "##.##..##.##",
    "############",
    "############",
    "+##########+",
    "............",
  ],
  skull: [
    "...+####+...",
    ".+########+.",
    ".##########.",
    "############",
    "##+..##..+##",
    "##...##...##",
    "###+####+###",
    "+####..####+",
    ".+########+.",
    "..########..",
    "..##.##.##..",
    "...+####+...",
  ],
  moon: [
    "....+###+...",
    "..+###+.....",
    ".+###.......",
    ".###........",
    "####........",
    "####........",
    "####.......+",
    "####+.....+#",
    "+####+...+##",
    ".+#########+",
    "..+#######+.",
    "....+###+...",
  ],
  leaf: [
    ".........###",
    ".......#####",
    ".....######+",
    "....#####.##",
    "...####.###+",
    "..####.####.",
    "..###.####..",
    "..##.####...",
    "..+.####....",
    ".+.+##+.....",
    ".#..........",
    "#...........",
  ],
  flame: [
    "......#.....",
    ".....##.....",
    ".....###....",
    "....+###....",
    "...+####+...",
    "..+###+##+..",
    "..####.###..",
    ".####..+###.",
    ".###+...###.",
    ".###....+##.",
    "..###..###..",
    "...+####+...",
  ],
};

/** One path per tone, merging horizontal runs, so a tag is two nodes, not ~100. */
function pixelPaths(rows: readonly string[]): { full: string; half: string } {
  let full = "";
  let half = "";
  rows.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      let end = x;
      while (end < row.length && row[end] === ch) end += 1;
      const run = `M${x} ${y}h${end - x}v1h-${end - x}z`;
      if (ch === "#") full += run;
      else if (ch === "+") half += run;
      x = end;
    }
  });
  return { full, half };
}

const PATHS = Object.fromEntries(
  Object.entries(PIXELS).map(([id, rows]) => [id, pixelPaths(rows)]),
) as Record<GuildTagIcon, { full: string; half: string }>;

/** Use 12 or 24: other sizes scale the grid by a fraction and blur it. */
export function PixelGuildIcon({
  icon,
  size = 12,
  className = "",
}: {
  icon: GuildTagIcon;
  size?: number;
  className?: string;
}) {
  const paths = PATHS[icon] ?? PATHS.star;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      shapeRendering="crispEdges"
      aria-hidden
      focusable="false"
      className={className}
    >
      <path d={paths.full} fill="currentColor" />
      {paths.half && <path d={paths.half} fill="currentColor" opacity={0.5} />}
    </svg>
  );
}

/** True for colours too dark to read on a dark grey pill. */
function isNearBlack(raw: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(raw.trim());
  if (!m) return false;
  const v = Number.parseInt(m[1], 16);
  return ((v >> 16) & 255) + ((v >> 8) & 255) + (v & 255) < 120;
}

export function GuildTagBadge({
  tag,
  size = "md",
  className = "",
  onActivate,
}: {
  tag: GuildTag;
  size?: "sm" | "md";
  className?: string;
  onActivate?: () => void;
}) {
  const { t } = useI18n();
  const small = size === "sm";
  // Discord's look: a quiet grey pill in the text colour, with only the
  // badge carrying the tag's colour. A near-black colour would vanish on a
  // dark pill, so that badge falls back to the text colour.
  const iconColor = guildTagForeground(tag.color) === "#ffffff" && isNearBlack(tag.color) ? undefined : tag.color;
  return (
    <span
      className={`inline-flex shrink-0 select-none items-center justify-center whitespace-nowrap rounded-[4px] font-semibold leading-none text-text-normal ${
        small ? "h-[18px] gap-[4px] px-[5px] text-[12px]" : "h-[20px] gap-[5px] px-[6px] text-[13px]"
      } ${onActivate ? "cursor-pointer transition-colors duration-100 hover:bg-[color-mix(in_srgb,var(--text-normal)_16%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" : ""} ${className}`}
      style={{ backgroundColor: "color-mix(in srgb, var(--text-normal) 10%, transparent)" }}
      role={onActivate ? "button" : undefined}
      tabIndex={onActivate ? 0 : undefined}
      onClick={
        onActivate
          ? (event) => {
              event.stopPropagation();
              onActivate();
            }
          : undefined
      }
      onKeyDown={
        onActivate
          ? (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              onActivate();
            }
          : undefined
      }
      title={onActivate ? (tag.is_private ? t("Private space — click for details") : t("View this space")) : t("Guild tag: {tag}", { tag: tag.tag })}
      aria-label={`Guild tag ${tag.tag}${onActivate ? ", view space" : ""}`}
    >
      <span className="flex" style={iconColor ? { color: iconColor } : undefined}>
        <PixelGuildIcon icon={tag.icon} size={12} />
      </span>
      <span className="translate-y-[0.5px]">{tag.tag}</span>
    </span>
  );
}

/**
 * Read and show a user's worn guild tag. The store batches reads, so this can
 * sit next to every name without one request per row.
 */
export function GuildTag({
  userId,
  size = "md",
  className = "",
}: {
  userId?: string | null;
  size?: "sm" | "md";
  className?: string;
}) {
  const tag = useGuildTag(userId);
  if (!tag) return null;
  return (
    <GuildTagBadge
      tag={tag}
      size={size}
      className={className}
      onActivate={() => showGuildTagSpace(tag.server_id)}
    />
  );
}
