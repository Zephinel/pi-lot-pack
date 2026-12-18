/**
 * The ways an item can be drawn, as settings: bare text, and blocks: pills that meet at a round edge, and blocks that meet at arrows that
 * end in an arrow toward the middle. What a test draws in every way.
 */
export const LOOKS = {
  plain: {},
  pill: { join: "round" },
  arrow: { join: "arrow", ends: { outer: "flat", inner: "arrow" } },
};
/** One shape at both of a block's ends. */
export const bothEnds = (end) => ({ outer: end, inner: end });
