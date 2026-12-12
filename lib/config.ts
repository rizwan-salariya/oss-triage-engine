// All detection thresholds live here. The UI sliders override these at runtime.
export const DEFAULTS = {
  maxPriorMerged: 25,      // churn: above this many merged PRs the author is treated as a core maintainer, not an outside contributor
  slaDays: 7,              // churn: days a PR may wait for a maintainer reply
  minPriorMerged: 2,       // churn: prior merged PRs that make someone a "repeat" contributor
  recentDays: 30,          // bottleneck: recent window
  baselineDays: 90,        // bottleneck/regression: baseline window before the recent one
  bottleneckRatio: 1.5,    // bottleneck: recent median / baseline median
  regressionWindowDays: 7, // regression: days after a release to count bug issues
  regressionRatio: 2,      // regression: post-release bugs / expected bugs
  minBottleneckDays: 1,    // bottleneck: recent median must also be at least this many days slower
  highScore: 70,
  watchScore: 40,
};
export type Config = typeof DEFAULTS;
