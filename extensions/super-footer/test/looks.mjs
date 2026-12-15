/**
 * The ways an item can be drawn, as settings: the two looks, and plain with blocks: round pills apart, and blocks
 * joined at arrows. What a test draws in every way.
 */
export const LOOKS = {
  plain: { skin: "plain" },
  bracket: { skin: "bracket" },
  pill: { skin: "plain", join: { plain: "pill" } },
  arrow: { skin: "plain", join: { plain: "arrow" } },
};
