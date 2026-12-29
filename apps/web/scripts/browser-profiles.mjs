export const browserProfiles = {
  chromium: { device: "Desktop Chrome", engine: "chromium" },
  "mobile-chromium": { device: "Pixel 7", engine: "chromium" },
  "mobile-webkit": { device: "iPhone 15", engine: "webkit" },
  webkit: {
    device: "Desktop Safari",
    engine: "webkit",
    // 13.6-inch MacBook Air Retina screen in CSS pixels at DPR 2.
    screen: { width: 1280, height: 832 },
  },
  firefox: { device: "Desktop Firefox", engine: "firefox" },
};

/** @param {Partial<Record<keyof typeof browserProfiles, number>>} counts */
const matrix = (counts) =>
  Object.entries(counts).flatMap(([profile, shards]) =>
    Array.from({ length: shards }, (_, index) => ({
      profile,
      engine: browserProfiles[/** @type {keyof typeof browserProfiles} */ (profile)].engine,
      shard: index + 1,
    })),
  );

export const pullRequestBrowserMatrix = matrix({ chromium: 4, "mobile-webkit": 10 });
const manualBrowserMatrix = matrix({
  chromium: 2,
  "mobile-chromium": 2,
  "mobile-webkit": 5,
  webkit: 4,
});
const nightlyBrowserMatrix = [...manualBrowserMatrix, ...matrix({ firefox: 2 })];

/** @param {string | undefined} event */
export function browserMatrixForEvent(event) {
  if (event === "pull_request") return pullRequestBrowserMatrix;
  if (event === "schedule") return nightlyBrowserMatrix;
  return manualBrowserMatrix;
}
