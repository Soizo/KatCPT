/** The scroll-to-bottom affordance appears only once the person has scrolled
 *  more than a screenful away from the bottom — not on a near-bottom threshold,
 *  which would fire on the reserved breathing room below the last message. */

export type ScrollMetrics = {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
};

export const isScrollToBottomVisible = ({
  scrollHeight,
  scrollTop,
  clientHeight,
}: ScrollMetrics): boolean =>
  scrollHeight - scrollTop - clientHeight > clientHeight;
