/**
 * The Disband Shop catalogue.
 *
 * Presentation and stable ownership IDs. Checkout prices come from the
 * server-side shop_items table; keep the catalogue migration in sync.
 */

import type { DecorationDesign } from "@/components/shop/decorations/designs";
import type { SkinDesign } from "@/components/shop/skins/designs";

export type ShopCategory = "name" | "ring" | "overlay";

export interface CosmeticArt {
  still: string;
  animated: string;
  /** Canvas size relative to the avatar diameter, calibrated to its opening. */
  scale?: number;
  /** Vertical correction in avatar diameters. */
  offsetY?: number;
}

export type FlightDesign = "aurelian" | "nightflight" | "roseling";
export type SketchDesign = "graphite" | "blue-note" | "margins" | "red-thread";

export interface ShopItem {
  /** Stable slug. Stored on the profile when equipped; never renumber these. */
  id: string;
  name: string;
  description: string;
  category: ShopCategory;
  /** Minimum $2, per product decision. */
  priceCents: number;
  /**
   * Live sale price from the database (`shop_items.sale_price_cents`), merged
   * in by the storefront. Never set by hand: the server is the only writer,
   * and checkout charges it only after revalidating it against the row.
   */
  salePriceCents?: number | null;
  /** The CSS class that renders it, when there is no artwork. */
  className: string;
  /**
   * Authored artwork, as a path under /public — the preferred renderer.
   *
   * Drop a .lottie or .json export at this path and the effect switches from
   * the generated fallback to the real thing with no other change. Everything
   * that renders a cosmetic checks here first.
   */
  lottie?: string;
  /** Decorations mount over the avatar rather than behind it. */
  overAvatar?: boolean;
  art?: CosmeticArt;
  collection?: string;
  /** Illustrated atlas with separately hinged wings, jewelry, and accents. */
  flight?: FlightDesign;
  sketch?: SketchDesign;
  /** Drawn, layered avatar decoration (components/shop/decorations). */
  decoration?: DecorationDesign;
  /** Drawn, animated profile skin (components/shop/skins). */
  skin?: SkinDesign;
  /**
   * Built and previewable (the decoration lab), but not on sale yet: it has
   * no shop_items row, so checkout would refuse it.
   */
  unreleased?: boolean;
}

/** Where shop artwork lives. Keep exports named after the item id. */
export const LOTTIE_DIR = "/shop/lottie";

/** The artwork path for an item, if it has one. */
export function lottieSrc(id: string | null | undefined): string | null {
  return shopItem(id)?.lottie ?? null;
}

export const SHOP_CATEGORIES: { id: ShopCategory; label: string; blurb: string }[] = [
  // Name effects are no longer sold. Anyone who bought one keeps it (the
  // items stay in SHOP_ITEMS so they still render), and the shop offers a
  // way to take it off.
  {
    id: "ring",
    label: "Avatar decorations",
    blurb: "Illustrated, animated frames that travel with your avatar.",
  },
  {
    id: "overlay",
    label: "Profile skins",
    blurb: "Animated artwork around your profile, with room for your story.",
  },
];

/* ------------------------------------------------------------------ name */

const NAME_EFFECTS: ShopItem[] = [
  { id: "name-shimmer", name: "Shimmer", description: "A slow band of light travelling across the letters.", priceCents: 200, className: "fx-name-shimmer", category: "name" },
  { id: "name-rainbow", name: "Rainbow", description: "The full spectrum, cycling gently.", priceCents: 250, className: "fx-name-rainbow", category: "name" },
  { id: "name-aurora", name: "Aurora", description: "Green and violet drifting like northern lights.", priceCents: 300, className: "fx-name-aurora", category: "name" },
  { id: "name-ember", name: "Ember", description: "Warm coals fading from amber to red.", priceCents: 250, className: "fx-name-ember", category: "name" },
  { id: "name-frost", name: "Frost", description: "Pale blue with a cold glint.", priceCents: 250, className: "fx-name-frost", category: "name" },
  { id: "name-neon", name: "Neon", description: "A tube sign with an honest flicker.", priceCents: 300, className: "fx-name-neon", category: "name" },
  { id: "name-glitch", name: "Glitch", description: "Channel-split judder, once every few seconds.", priceCents: 350, className: "fx-name-glitch", category: "name" },
  { id: "name-chrome", name: "Chrome", description: "Polished metal with a moving highlight.", priceCents: 300, className: "fx-name-chrome", category: "name" },
  { id: "name-wave", name: "Wave", description: "Letters rising and falling in sequence.", priceCents: 300, className: "fx-name-wave", category: "name" },
  { id: "name-pulse", name: "Pulse", description: "A steady breath of brightness.", priceCents: 200, className: "fx-name-pulse", category: "name" },
  { id: "name-gold", name: "Gold leaf", description: "Struck gold with a slow sheen.", priceCents: 350, className: "fx-name-gold", category: "name" },
  { id: "name-toxic", name: "Toxic", description: "Acid green with a faint radioactive glow.", priceCents: 250, className: "fx-name-toxic", category: "name" },
  { id: "name-sunset", name: "Sunset", description: "Orange into pink into deep blue.", priceCents: 250, className: "fx-name-sunset", category: "name" },
  { id: "name-vhs", name: "VHS", description: "Tracking lines and a red/blue fringe.", priceCents: 350, className: "fx-name-vhs", category: "name" },
  { id: "name-starlight", name: "Starlight", description: "Cool white with points of light passing through.", priceCents: 300, className: "fx-name-starlight", category: "name" },
];

/* ------------------------------------------------------------------ ring */

const AVATAR_RINGS: ShopItem[] = [
  { id: "ring-orbit", name: "Orbit", description: "A single point circling your avatar.", priceCents: 400, className: "fx-ring-orbit", category: "ring" },
  { id: "ring-conic", name: "Prism", description: "A conic sweep of colour, turning faster on hover.", priceCents: 450, className: "fx-ring-conic", category: "ring" },
  { id: "ring-pulse", name: "Sonar", description: "Rings that expand outward and fade.", priceCents: 400, className: "fx-ring-pulse", category: "ring" },
  { id: "ring-flame", name: "Flame", description: "A flickering edge of fire.", priceCents: 500, className: "fx-ring-flame", category: "ring" },
  { id: "ring-frost", name: "Glacier", description: "Cold blue with a crystalline shimmer.", priceCents: 450, className: "fx-ring-frost", category: "ring" },
  { id: "ring-dashed", name: "Rotary", description: "A dashed ring that spins up when hovered.", priceCents: 300, className: "fx-ring-dashed", category: "ring" },
  { id: "ring-glow", name: "Halo", description: "A soft bloom in your accent colour.", priceCents: 300, className: "fx-ring-glow", category: "ring" },
  { id: "ring-aurora", name: "Aurora ring", description: "Slow green and violet curtains.", priceCents: 500, className: "fx-ring-aurora", category: "ring" },
  { id: "ring-sparkle", name: "Sparkle", description: "Small lights that catch at the edge.", priceCents: 450, className: "fx-ring-sparkle", category: "ring" },
  { id: "ring-gold", name: "Laurel", description: "A heavy gold band with a travelling sheen.", priceCents: 550, className: "fx-ring-gold", category: "ring" },
  { id: "ring-void", name: "Void", description: "Deep purple that drinks the light around it.", priceCents: 500, className: "fx-ring-void", category: "ring" },
  { id: "ring-circuit", name: "Circuit", description: "Traces of current running the circumference.", priceCents: 550, className: "fx-ring-circuit", category: "ring" },
  { id: "ring-bubble", name: "Soap", description: "An iridescent film, like a bubble's surface.", priceCents: 450, className: "fx-ring-bubble", category: "ring" },
  { id: "ring-static", name: "Static", description: "A restless, noisy border.", priceCents: 350, className: "fx-ring-static", category: "ring" },
];

/* --------------------------------------------------------------- overlay */

/**
 * Overlays. The ones with an authored scene in
 * components/shop/effects/ProfileEffect.tsx are drawn SVG with their own
 * choreography; the rest are still the older CSS-gradient pass and are due the
 * same treatment. `hasScene` is what the renderer keys off.
 */
const PROFILE_EFFECTS: ShopItem[] = [
  { id: "fx-hydro", name: "Hydro Bloom", description: "Water gathers below and rises in heavy blobs that stretch and burst.", priceCents: 800, className: "fx-overlay-plain", category: "overlay" },
  { id: "fx-starfall", name: "Starfall", description: "A turning field of stars, with meteors that streak across on their own time.", priceCents: 750, className: "fx-overlay-plain", category: "overlay" },
  { id: "fx-tempest", name: "Tempest", description: "Rain on a hard slant, lit every so often by a forked bolt.", priceCents: 900, className: "fx-overlay-plain", category: "overlay" },
  { id: "fx-rune", name: "Arcane Circle", description: "Two rune rings turning against each other around a breathing sigil.", priceCents: 900, className: "fx-overlay-plain", category: "overlay" },
  { id: "fx-snow", name: "Snowfall", description: "Flakes drifting down the card.", priceCents: 500, className: "fx-overlay-snow", category: "overlay" },
  { id: "fx-embers", name: "Embers", description: "Sparks rising from the bottom edge.", priceCents: 550, className: "fx-overlay-embers", category: "overlay" },
  { id: "fx-stars", name: "Stardust", description: "A slow field of turning stars.", priceCents: 500, className: "fx-overlay-stars", category: "overlay" },
  { id: "fx-rain", name: "Rain", description: "Fine rain across the whole card.", priceCents: 500, className: "fx-overlay-rain", category: "overlay" },
  { id: "fx-petals", name: "Petals", description: "Blossom falling and turning.", priceCents: 600, className: "fx-overlay-petals", category: "overlay" },
  { id: "fx-matrix", name: "Cascade", description: "Green characters running down.", priceCents: 650, className: "fx-overlay-matrix", category: "overlay" },
  { id: "fx-bubbles", name: "Bubbles", description: "Bubbles rising and wobbling.", priceCents: 500, className: "fx-overlay-bubbles", category: "overlay" },
  { id: "fx-fireflies", name: "Fireflies", description: "Lights wandering and blinking out.", priceCents: 600, className: "fx-overlay-fireflies", category: "overlay" },
  { id: "fx-aurora", name: "Aurora veil", description: "Curtains of light across the top.", priceCents: 700, className: "fx-overlay-aurora", category: "overlay" },
  { id: "fx-confetti", name: "Confetti", description: "Paper falling and tumbling.", priceCents: 550, className: "fx-overlay-confetti", category: "overlay" },
  { id: "fx-scanline", name: "Scanlines", description: "A CRT roll passing down the card.", priceCents: 450, className: "fx-overlay-scanline", category: "overlay" },
];

export const FLIGHT_COLLECTIONS = [
  { id: "aurelian", name: "Aurelian", line: "A little room to spread your wings.", description: "Ivory feathers open in a slow wingbeat. An opal pendant swings beneath a gold frame.", ringId: "ring-aurelian", profileId: "fx-aurelian", color: "#ecd6a1", surface: "#302c26", ringPrice: 499, profilePrice: 649 },
  { id: "nightflight", name: "Nightflight", line: "Made for your midnight hours.", description: "Violet bat wings fold and unfurl, with a swinging crescent and scattered starlight.", ringId: "ring-nightflight", profileId: "fx-nightflight", color: "#bea5eb", surface: "#262032", ringPrice: 449, profilePrice: 599 },
  { id: "roseling", name: "Roseling", line: "Something soft. Something alive.", description: "Rose butterfly wings flutter in pairs. A little heart charm sways among drifting petals.", ringId: "ring-roseling", profileId: "fx-roseling", color: "#efb2bf", surface: "#35252b", ringPrice: 399, profilePrice: 549 },
] as const;

const ILLUSTRATED_COLLECTIONS = [
  { id: "tideglass", name: "Tideglass", line: "A little ocean. All yours.", description: "Pearlescent waves, sea-glass blues, and a shell tucked into the tide.", ringId: "ring-bubble", profileId: "fx-hydro", color: "#8adeec", surface: "#142d37" },
  { id: "moonmoth", name: "Moonmoth", line: "For the after-hours crowd.", description: "Violet wings, tiny moon charms, and a garden that wakes up after dark.", ringId: "ring-gold", profileId: "fx-sakura-night", color: "#c9b1f2", surface: "#2a213d" },
  { id: "emberwing", name: "Emberwing", line: "Leave a warm impression.", description: "Copper feathers and sunstone details, with a quiet flicker of fire.", ringId: "ring-flame", profileId: "fx-embers", color: "#f6b184", surface: "#3a2421" },
] as const;

export const SKETCH_COLLECTIONS = [
  { id: "graphite", name: "Graphite", line: "Just a little pencil work.", description: "Loose pencil circles with a quiet, hand-drawn flicker. Simple enough to wear every day.", ringId: "ring-graphite", profileId: null, color: "#dbd8d0", surface: "#292b2d", price: 200 },
  { id: "blue-note", name: "Blue Note", line: "From the corner of your notebook.", description: "A fine blue-ink loop, a little star, and a short underline that draws itself back in.", ringId: "ring-blue-note", profileId: null, color: "#9fbff0", surface: "#222b36", price: 249 },
  { id: "margins", name: "Margins", line: "A small mark of your own.", description: "Four imperfect chalk brackets. Tiny registration marks appear one at a time around your picture.", ringId: "ring-margins", profileId: null, color: "#d9d5be", surface: "#2e2d28", price: 249 },
  { id: "red-thread", name: "Red Thread", line: "One line. A little connection.", description: "A thin red sketch loop with a hand-tied knot. A short highlight slowly follows the thread.", ringId: "ring-red-thread", profileId: null, color: "#eaa1a0", surface: "#342627", price: 299 },
] as const;

const SKETCH_ITEMS: ShopItem[] = SKETCH_COLLECTIONS.map((collection) => ({
  id: collection.ringId, name: collection.name, description: collection.description,
  category: "ring", priceCents: collection.price, className: "fx-ring-art",
  overAvatar: true, sketch: collection.id, collection: collection.id,
}));

const FLIGHT_ITEMS: ShopItem[] = FLIGHT_COLLECTIONS.flatMap((collection) => [
  { id: collection.ringId, name: collection.name, description: collection.description, category: "ring", priceCents: collection.ringPrice, className: "fx-ring-art", overAvatar: true, flight: collection.id, collection: collection.id },
  { id: collection.profileId, name: `${collection.name} · Profile skin`, description: collection.description, category: "overlay", priceCents: collection.profilePrice, className: "fx-overlay-art", flight: collection.id, collection: collection.id },
]);

const ART_UPGRADES = new Map<string, Partial<ShopItem>>(
  ILLUSTRATED_COLLECTIONS.flatMap((collection) => {
    const art = (kind: "ring" | "profile"): CosmeticArt => ({
      still: `/shop/art/${collection.id}-${kind}.webp`,
      animated: `/shop/art/${collection.id}-${kind}.animated.webp`,
      ...(kind === "ring" ? {
        scale: collection.id === "tideglass" ? 1.50 : 1.58,
        offsetY: collection.id === "moonmoth" ? .07 : collection.id === "emberwing" ? .025 : -.015,
      } : {}),
    });
    return [
      [collection.ringId, { name: collection.name, description: collection.description, collection: collection.id, art: art("ring"), overAvatar: true, className: "fx-ring-art" }],
      [collection.profileId, { name: `${collection.name} · Profile skin`, description: collection.description, collection: collection.id, art: art("profile"), className: "fx-overlay-art" }],
    ] as [string, Partial<ShopItem>][];
  }),
);

/*
 Avatar decorations, October 2026. Drawn SVG with a back and a front layer
 and a hover performance each. Graphite keeps its id (it has owners) and
 trades its old sketch for the redrawn one; the rest are new.
*/
const DECORATION_ITEMS: ShopItem[] = ([
  { id: "ring-round-the-world", name: "'Round The World", description: "A little race car doing laps of your picture. Hover and it puts its foot down.", priceCents: 499, decoration: "round-the-world" },
  { id: "ring-angelic", name: "Angelic", description: "A gold halo that floats over your head and glows brighter when someone hovers.", priceCents: 449, decoration: "angelic" },
  { id: "ring-treat-no-trick", name: "Treat, No Trick", description: "A dark skull holding your picture in its jaws. Hover and it bites, twice.", priceCents: 549, decoration: "treat-no-trick" },
  { id: "ring-devils-demise", name: "Devil's Demise", description: "Two red horns. Hover and they catch fire.", priceCents: 399, decoration: "devils-demise" },
  { id: "ring-love-you-forever", name: "Love You Forever", description: "Three hearts up the side of your picture that beat in turn on hover.", priceCents: 349, decoration: "love-you-forever" },
  { id: "ring-on-guard", name: "On Guard!", description: "Crossed cutlasses that rise and duel when someone hovers.", priceCents: 549, decoration: "on-guard" },
  { id: "ring-snowed-in", name: "Snowed In", description: "Your picture sealed in a snow globe. Hover and someone gives it a good shake.", priceCents: 499, decoration: "snowed-in" },
  { id: "ring-on-repeat", name: "On Repeat", description: "Big mint headphones with a little equaliser. Hover and the beat drops.", priceCents: 449, decoration: "on-repeat" },
  { id: "ring-spellbound", name: "Spellbound", description: "A patched, starry wizard's hat. Hover and it hops, flinging stars round your picture.", priceCents: 499, decoration: "spellbound" },
  { id: "ring-tangled-up", name: "Tangled Up", description: "A coral octopus hugging your head. Hover and it squeezes, twice.", priceCents: 549, decoration: "tangled-up" },
  { id: "ring-slurp", name: "Slurp!", description: "Your picture in a steaming bowl of ramen. Hover and the chopsticks go in for noodles.", priceCents: 449, decoration: "slurp" },
  { id: "ring-cat-ears", name: "Cat Ears", description: "Fluffy black cat ears on your head. Hover and they shake, and you blush. :3", priceCents: 399, decoration: "cat-ears" },
  { id: "ring-sunseeker", name: "Sunseeker", description: "Your face in a sunflower, with a bumblebee close by. Hover and the bee takes a lap.", priceCents: 399, decoration: "sunseeker" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, category: "ring" as const, className: "fx-ring-art", overAvatar: true }));

/*
 Avatar decorations, December 2026: the night-and-motion collection. Each
 idle loop is the whole performance (they move all the time, slowly), and
 hover only lifts a light or a trail. Listed ahead of the October set, so
 the newest work leads the shop. Their shop_items rows are migration 0287.
*/
const NIGHT_DECORATIONS: ShopItem[] = ([
  { id: "ring-moonlit-orbit", name: "Moonlit Orbit", description: "A little cratered moon on a slow, tilted orbit, slipping behind your picture and back, with two stars keeping their own time.", priceCents: 499, decoration: "moonlit-orbit" },
  { id: "ring-liquid-chrome", name: "Liquid Chrome", description: "A ring of liquid metal that never quite holds its shape, with a highlight running round it and a bead that surfaces now and then.", priceCents: 549, decoration: "liquid-chrome" },
  { id: "ring-pixel-comet", name: "Pixel Comet", description: "A sharp little comet circling your picture, shedding a wake of pixels that hang for a moment and fade.", priceCents: 449, decoration: "pixel-comet" },
  { id: "ring-deep-sea-drifter", name: "Deep Sea Drifter", description: "A glassy jellyfish at your shoulder, pulsing upwards and drifting down again, its tentacles always a beat behind.", priceCents: 499, decoration: "deep-sea-drifter" },
  { id: "ring-koi-current", name: "Koi Current", description: "Two koi circling your picture on a thin current of water, passing behind you and coming round in front.", priceCents: 549, decoration: "koi-current" },
  { id: "ring-pocket-phantom", name: "Pocket Phantom", description: "A small sheet of glowing cloth that floats beside you, stretches, and every so often has a good look around.", priceCents: 399, decoration: "pocket-phantom" },
  { id: "ring-circuit-bloom", name: "Circuit Bloom", description: "A gunmetal flower with live circuitry. A pulse runs in along the traces, the core lights and the petals open, then fold away again.", priceCents: 549, decoration: "circuit-bloom" },
  { id: "ring-paper-plane", name: "Paper Plane", description: "A folded paper plane doing laps of your picture, banking on the corners and looping the loop, with a pencil trail behind it.", priceCents: 399, decoration: "paper-plane" },
  { id: "ring-crystal-resonance", name: "Crystal Resonance", description: "A cluster of amethyst crystals that turn at their own pace and breathe apart and back together as light sweeps across them.", priceCents: 499, decoration: "crystal-resonance" },
  { id: "ring-magnetic-field", name: "Magnetic Field", description: "Three thin bands of dark metal turning round your picture, bending gently, with tiny fragments tumbling along them.", priceCents: 449, decoration: "magnetic-field" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, category: "ring" as const, className: "fx-ring-art", overAvatar: true }));

// More avatar decorations from December 2026. Their shop_items rows are migration 0293.
const ringArt = { category: "ring", className: "fx-ring-art", overAvatar: true } as const;

const HOOD_DECORATIONS: ShopItem[] = [
  { ...ringArt, id: "ring-dark-green-hood", name: "Doom", description: "A heavy green hood drawn low over your picture and pinned with a silver medallion. Hover and a cold wind gets into the cloth.", priceCents: 549, decoration: "dark-green-hood" },
];

// The supporter decoration, December 2026: bought to help keep Disband
// online, and only on sale this month. Its shop_items row is migration 0304.
const SUPPORTER_DECORATIONS: ShopItem[] = ([
  { id: "ring-lifeline", name: "Lifeline", description: "For the people who kept Disband online. A gold band, a heartbeat of green light and a ruby heart that beats. Hover and it pumps. Only on sale in December 2026.", priceCents: 500, decoration: "lifeline" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, ...ringArt }));

// The Christmas collection. Each rests quietly and has one performance of its own on hover.
const CHRISTMAS_DECORATIONS: ShopItem[] = ([
  { id: "ring-north-star-express", name: "North Star Express", description: "A golden star on a railway of light. Hover and it sets off round your picture, dips behind you and pulls back in with a comet's tail.", priceCents: 549, decoration: "north-star-express" },
  { id: "ring-the-big-present", name: "The Big Present", description: "The one at the front of the pile. The bow slackens, the lid lifts and out come gold light, stars and confetti. Then it ties itself back up.", priceCents: 549, decoration: "the-big-present" },
  { id: "ring-christmas-lights", name: "Christmas Lights", description: "A string of lights wound round your picture. Hover and they flicker, go out and come back on one by one.", priceCents: 499, decoration: "christmas-lights" },
  { id: "ring-santa-hat", name: "Santa Hat", description: "Red velvet, a thick fur brim and a pom-pom with a life of its own. Hover and the hat tips to you, then drops back on in a puff of snow.", priceCents: 499, decoration: "santa-hat" },
  { id: "ring-cozy-christmas-fireplace", name: "Cozy Christmas Fireplace", description: "Stockings on the mantelpiece and a fire that's always lit. Hover to stoke it: embers fly and the lights come on one by one.", priceCents: 549, decoration: "cozy-christmas-fireplace" },
  { id: "ring-gingerbread-workshop", name: "Gingerbread Workshop", description: "Your picture, baked into a gingerbread house. The windows warm up, the chimney puffs and the sweets on the roof start hopping.", priceCents: 499, decoration: "gingerbread-workshop" },
  { id: "ring-frosted-winter-wreath", name: "Frosted Winter Wreath", description: "Fir, pine cones and red berries under fresh snow. A shimmer of frost runs round it while the bow catches the breeze.", priceCents: 499, decoration: "frosted-winter-wreath" },
  { id: "ring-golden-ornament-halo", name: "Golden Ornament Halo", description: "Glass baubles on a twist of gold, each hung with its own weight. Set them swinging and watch the light slide across.", priceCents: 499, decoration: "golden-ornament-halo" },
  { id: "ring-jingle-bell-ensemble", name: "Jingle Bell Ensemble", description: "Three brass bells on a red sleigh harness. They all ring, none of them quite together, and the ribbon flutters along.", priceCents: 449, decoration: "jingle-bell-ensemble" },
  { id: "ring-candy-cane-carousel", name: "Candy Cane Carousel", description: "Two candy canes on a golden rail. Hover for a turn: one swings in front, the other slips behind, with a little sugar in the air.", priceCents: 449, decoration: "candy-cane-carousel" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, ...ringArt }));

// Their shop_items rows, and the Christmas Lights decoration's, are migration 0294.
const CHRISTMAS_SKINS: ShopItem[] = ([
  { id: "fx-christmas-lights", name: "Christmas Lights", description: "Your whole profile wrapped in fairy lights, twinkling a colour at a time. Hover and they flicker. Made to match the avatar decoration.", priceCents: 599, skin: "christmas-lights" },
  { id: "fx-let-it-snow", name: "Let It Snow", description: "Snow falling from the top of your profile to the bottom, where it piles up into deep, soft drifts.", priceCents: 599, skin: "let-it-snow" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, category: "overlay" as const, className: "fx-overlay-art" }));

const DECORATION_UPGRADES = new Map<string, Partial<ShopItem>>([
  ["ring-graphite", { decoration: "graphite", description: "Pencil circles that won't sit still. Hover and they draw another." }],
]);

/*
 Profile skins, November 2026. Drawn SVG scenes around the card, each with
 an intro and a loop (components/shop/skins). Night Bloom keeps the old
 "Night bloom" id (it has an owner) and trades its painted loop for the new
 artwork; the rest are new. Skins are complete as listed here: no artwork
 upgrades apply to them.
*/
const SKIN_ITEMS: ShopItem[] = ([
  { id: "fx-sakura-night", name: "Night Bloom", description: "Cherry blossom after dark. Paper lanterns sway from a flowering branch while petals tumble past the moon.", priceCents: 800, skin: "night-bloom" },
  { id: "fx-snowbound", name: "Snowbound", description: "Icicles and fairy lights along the top, a snowman waving from the drifts and snow that never quite stops.", priceCents: 599, skin: "snowbound" },
  { id: "fx-event-horizon", name: "Event Horizon", description: "A black hole turning in the corner, a ringed planet with a moon of its own, and the odd shooting star.", priceCents: 649, skin: "event-horizon" },
  { id: "fx-sugar-rush", name: "Sugar Rush", description: "Pink icing dripping from the top, a sprinkled doughnut, a swirly lollipop and a shower of sprinkles.", priceCents: 549, skin: "sugar-rush" },
  { id: "fx-deep-end", name: "Deep End", description: "Sunlight through the waves, kelp swaying either side, a drifting jellyfish and a clam that keeps its pearl.", priceCents: 649, skin: "deep-end" },
  { id: "fx-cat-ears", name: "Cat Ears", description: "Fluffy black cat ears that twitch and shake, and a blush that comes and goes. :3", priceCents: 499, skin: "cat-ears" },
  { id: "fx-afterglow", name: "Afterglow", description: "A striped sun setting between neon mountains, a grid floor that runs on forever, and palms in the breeze.", priceCents: 599, skin: "afterglow" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, category: "overlay" as const, className: "fx-overlay-art" }));

/*
 Profile skins, December 2026: whole scenes built round the card's layout
 rather than pieces at its edges. Bright detail stays in the banner band and
 the floor; the middle, where the text sits, is kept dark and calm. Also in
 migration 0287.
*/
const NIGHT_SKINS: ShopItem[] = ([
  { id: "fx-midnight-express", name: "Midnight Express", description: "A seat by the window on the night train: hills and far-off city lights going by, the lamp lit and the tea still hot.", priceCents: 699, skin: "midnight-express" },
  { id: "fx-glass-garden", name: "Glass Garden", description: "A greenhouse after dark under a dome of glass, where the plants give the light and their leaves sway in the stillness.", priceCents: 649, skin: "glass-garden" },
  { id: "fx-stormwatch", name: "Stormwatch", description: "Heavy cloud rolling over a dark sea, a lighthouse on the headland, and lightning, far off, once in a while.", priceCents: 649, skin: "stormwatch" },
  { id: "fx-astral-archive", name: "Astral Archive", description: "A library adrift among the stars: books floating loose, an astrolabe and a great engraved ring slowly turning.", priceCents: 699, skin: "astral-archive" },
  { id: "fx-emberfall", name: "Emberfall", description: "Volcanic country at dusk: a glowing horizon, a smoking cone, and embers drifting up into the dark.", priceCents: 599, skin: "emberfall" },
] satisfies Omit<ShopItem, "category" | "className">[]).map((item) => ({ ...item, category: "overlay" as const, className: "fx-overlay-art" }));

// Stable IDs preserve previous purchases. Older effects remain wearable but
// are no longer offered to new buyers.
export const SHOP_ITEMS: ShopItem[] = [...SUPPORTER_DECORATIONS, ...HOOD_DECORATIONS, ...CHRISTMAS_DECORATIONS, ...NIGHT_DECORATIONS, ...SKETCH_ITEMS, ...DECORATION_ITEMS, ...CHRISTMAS_SKINS, ...NIGHT_SKINS, ...SKIN_ITEMS, ...FLIGHT_ITEMS, ...NAME_EFFECTS, ...AVATAR_RINGS, ...PROFILE_EFFECTS]
  .map((item) => (item.skin ? item : { ...item, ...ART_UPGRADES.get(item.id), ...DECORATION_UPGRADES.get(item.id) }));

export function isShopItemAvailable(item: ShopItem): boolean {
  // Avatar decorations are the drawn set only; the older sketch, flight and
  // illustrated frames are retired (no one owns them) and unreleased ones wait
  // for their shop_items row. Profile skins likewise: only the drawn scenes
  // are sold, and the older effects stay wearable for anyone who owns one.
  if (item.category === "ring") return !!item.decoration && !item.unreleased;
  if (item.category === "overlay") return !!item.skin && !item.unreleased;
  // Name effects: retired from sale, still worn by those who own one.
  return false;
}

/** Every drawn decoration, released or not, in catalogue order. */
export function decorationItems(): ShopItem[] {
  return SHOP_ITEMS.filter((item) => item.decoration);
}

/** Every drawn profile skin, released or not, in catalogue order. */
export function skinItems(): ShopItem[] {
  return SHOP_ITEMS.filter((item) => item.skin);
}

const BY_ID = new Map(SHOP_ITEMS.map((i) => [i.id, i]));

export function shopItem(id: string | null | undefined): ShopItem | null {
  if (!id) return null;
  return BY_ID.get(id) ?? null;
}

export function itemsIn(category: ShopCategory): ShopItem[] {
  return SHOP_ITEMS.filter((i) => i.category === category);
}

/** The class to hang on an element for `id`, or "" when nothing is equipped. */
export function effectClass(id: string | null | undefined): string {
  return shopItem(id)?.className ?? "";
}

export function formatPrice(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/**
 * What an item actually costs. A sale price only counts when it is positive
 * and strictly below the regular price — anything else is treated as no
 * sale, so a bad database value can never raise a price or zero one out.
 * Checkout re-runs this same check server-side; the client copy is display.
 */
export function effectivePriceCents(priceCents: number, salePriceCents: number | null | undefined): number {
  if (
    typeof salePriceCents === "number" &&
    Number.isSafeInteger(salePriceCents) &&
    salePriceCents > 0 &&
    salePriceCents < priceCents
  ) {
    return salePriceCents;
  }
  return priceCents;
}
