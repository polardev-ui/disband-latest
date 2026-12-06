import type { DesignSpec } from "../Decoration";
import { angelic } from "./angelic";
import { candyCaneCarousel } from "./candyCaneCarousel";
import { gingerbreadWorkshop } from "./gingerbreadWorkshop";
import { goldenOrnamentHalo } from "./goldenOrnamentHalo";
import { jingleBellEnsemble } from "./jingleBellEnsemble";
import { frostedWinterWreath } from "./frostedWinterWreath";
import { northStarExpress } from "./northStarExpress";
import { cozyChristmasFireplace } from "./cozyChristmasFireplace";
import { theBigPresent } from "./theBigPresent";
import { christmasLights } from "./christmasLights";
import { santaHat } from "./santaHat";
import { darkGreenHood } from "./darkGreenHood";
import { circuitBloom } from "./circuitBloom";
import { crystalResonance } from "./crystalResonance";
import { deepSeaDrifter } from "./deepSeaDrifter";
import { koiCurrent } from "./koiCurrent";
import { lifeline } from "./lifeline";
import { liquidChrome } from "./liquidChrome";
import { magneticField } from "./magneticField";
import { moonlitOrbit } from "./moonlitOrbit";
import { paperPlane } from "./paperPlane";
import { pixelComet } from "./pixelComet";
import { pocketPhantom } from "./pocketPhantom";
import { catEars } from "./catEars";
import { devilsDemise } from "./devilsDemise";
import { graphite } from "./graphite";
import { loveYouForever } from "./loveYouForever";
import { onGuard } from "./onGuard";
import { onRepeat } from "./onRepeat";
import { roundTheWorld } from "./roundTheWorld";
import { slurp } from "./slurp";
import { snowedIn } from "./snowedIn";
import { spellbound } from "./spellbound";
import { sunseeker } from "./sunseeker";
import { tangledUp } from "./tangledUp";
import { treatNoTrick } from "./treatNoTrick";

export type DecorationDesign =
  | "graphite"
  | "round-the-world"
  | "angelic"
  | "treat-no-trick"
  | "devils-demise"
  | "love-you-forever"
  | "on-guard"
  | "snowed-in"
  | "on-repeat"
  | "spellbound"
  | "tangled-up"
  | "slurp"
  | "sunseeker"
  | "cat-ears"
  // The night-and-motion collection, December 2026.
  | "moonlit-orbit"
  | "liquid-chrome"
  | "pixel-comet"
  | "deep-sea-drifter"
  | "koi-current"
  | "pocket-phantom"
  | "circuit-bloom"
  | "paper-plane"
  | "crystal-resonance"
  | "magnetic-field"
  // The Christmas collection, December 2026.
  | "candy-cane-carousel"
  | "gingerbread-workshop"
  | "golden-ornament-halo"
  | "jingle-bell-ensemble"
  | "frosted-winter-wreath"
  | "north-star-express"
  | "cozy-christmas-fireplace"
  | "the-big-present"
  | "santa-hat"
  | "christmas-lights"
  // Sold as "Doom".
  | "dark-green-hood"
  // The December 2026 supporter decoration.
  | "lifeline";

export const DESIGNS: Record<DecorationDesign, DesignSpec> = {
  graphite,
  "round-the-world": roundTheWorld,
  angelic,
  "treat-no-trick": treatNoTrick,
  "devils-demise": devilsDemise,
  "love-you-forever": loveYouForever,
  "on-guard": onGuard,
  "snowed-in": snowedIn,
  "on-repeat": onRepeat,
  spellbound,
  "tangled-up": tangledUp,
  slurp,
  sunseeker,
  "cat-ears": catEars,
  "moonlit-orbit": moonlitOrbit,
  "liquid-chrome": liquidChrome,
  "pixel-comet": pixelComet,
  "deep-sea-drifter": deepSeaDrifter,
  "koi-current": koiCurrent,
  "pocket-phantom": pocketPhantom,
  "circuit-bloom": circuitBloom,
  "paper-plane": paperPlane,
  "crystal-resonance": crystalResonance,
  "magnetic-field": magneticField,
  "candy-cane-carousel": candyCaneCarousel,
  "gingerbread-workshop": gingerbreadWorkshop,
  "golden-ornament-halo": goldenOrnamentHalo,
  "jingle-bell-ensemble": jingleBellEnsemble,
  "frosted-winter-wreath": frostedWinterWreath,
  "north-star-express": northStarExpress,
  "cozy-christmas-fireplace": cozyChristmasFireplace,
  "the-big-present": theBigPresent,
  "santa-hat": santaHat,
  "christmas-lights": christmasLights,
  "dark-green-hood": darkGreenHood,
  lifeline,
};
