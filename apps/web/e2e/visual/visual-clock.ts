import type { Page } from "@playwright/test";

/**
 * Spec 021 T120: relative times ("hace 3 h") and the seven-day series depend on today's date, so every visual screen
 * renders at one fixed moment: three hours after the fixtures' STAMP (2026-12-10T15:00Z).
 */
export const VISUAL_NOW = new Date("2026-12-10T18:00:00.000Z");

export async function fixVisualClock(page: Page): Promise<void> {
  await page.clock.setFixedTime(VISUAL_NOW);
}
