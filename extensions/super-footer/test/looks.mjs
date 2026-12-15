/**
 * The ways an item can be drawn, as settings: the two looks, and plain with blocks: round pills apart, and blocks
 * joined at arrows with arrow ends. What a test draws in every way.
 */
export const LOOKS = {
  plain: { skin: "plain" },
  bracket: { skin: "bracket" },
  pill: { skin: "plain", join: { plain: "apart" } },
  arrow: { skin: "plain", join: { plain: "arrow" }, ends: "arrow" },
};
