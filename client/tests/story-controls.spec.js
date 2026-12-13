import { test, expect, openApp, quietFirstVisit, settleAnimations } from './helpers.js';

test.use({ hasTouch: true, reducedMotion: 'reduce' });

async function openStory(page, width, height) {
  await page.setViewportSize({ width, height });
  await quietFirstVisit(page);
  await openApp(page, '#/explore/battle-of-long-island');
  await expect(page.locator('.event-card-title')).toHaveText('Battle of Long Island');
}

// A displayed control can still be clipped by the sheet or the viewport.
// Intersect the actual scrollport, then tap the control a reader needs.
for (const [width, height] of [[320, 568], [390, 844], [667, 375], [768, 1024]]) {
  test(`story controls stay reachable at ${width}×${height}`, async ({ page }) => {
    await openStory(page, width, height);
    const heading = page.locator('.header-content h1');
    expect(await heading.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    const toggle = page.getByRole('button', { name: 'Story controls' });
    await toggle.tap();
    const panel = page.locator('.sheet-controls-panel');
    await expect(panel).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('.bottom-sheet-content')).toHaveJSProperty('inert', true);
    const colonies = panel.getByRole('checkbox');
    await colonies.scrollIntoViewIfNeeded();
    await expect(colonies).toBeInViewport({ ratio: 0.99 });
    await colonies.tap();
    await expect(colonies).toBeChecked();
    await toggle.tap();
    await expect(page.locator('.bottom-sheet-content')).toHaveJSProperty('inert', false);
    await expect(page.locator('.event-card-title')).toBeInViewport();
  });
}

for (const [width, height] of [[320, 568], [768, 1024], [844, 390], [932, 325], [1280, 800]]) {
  test(`the tenth search result can be read and selected at ${width}×${height}`, async ({ page }) => {
    await openStory(page, width, height);
    if (width <= 768) await page.getByRole('button', { name: 'Story controls' }).tap();
    const search = page.getByRole('combobox');
    await search.fill('battle');
    const options = page.getByRole('option');
    await expect(options).toHaveCount(10);
    await settleAnimations(page, '.search-results');
    for (let i = 0; i < 10; i++) await search.press('ArrowDown');
    const last = options.last();
    await expect(last).toHaveAttribute('aria-selected', 'true');
    await expect(last).toBeInViewport({ ratio: 0.98 });
    const title = await last.locator('.search-result-title').textContent();
    await last.tap();
    await expect(page.locator('.event-card-title')).toHaveText(title);
    await expect(page.locator('.event-card-title')).toBeInViewport();
  });
}

for (const [width, height] of [[844, 390], [932, 325]]) {
  test(`landscape keeps the map, filters and start of the card in reach at ${width}×${height}`, async ({ page }) => {
    await openStory(page, width, height);
    const map = page.locator('.scrolly-map-container');
    const card = page.locator('.desktop-event-card');
    const box = await map.boundingBox();
    expect(box.width + box.x).toBeLessThanOrEqual((await card.boundingBox()).x + 1);
    await expect(page.locator('.event-card-title')).toBeInViewport({ ratio: 0.99 });
    const toggle = page.getByRole('button', { name: 'Filter', exact: true });
    await toggle.tap();
    const filters = page.locator('.filters-panel');
    await expect(filters).toBeInViewport({ ratio: 0.99 });
    await filters.getByRole('checkbox').tap();
    await toggle.tap();
    await page.getByRole('button', { name: 'Focus cards' }).tap();
    await expect(page.locator('.event-card-title')).toBeInViewport({ ratio: 0.99 });
    await expect(card.locator('.event-card-image')).toBeInViewport({ ratio: 0.9 });
    const nav = card.locator('.event-card-nav');
    await nav.scrollIntoViewIfNeeded();
    await expect(nav).toBeInViewport({ ratio: 0.95 });
  });
}

test('the swipe hint dismisses on the first step', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, '#/explore/battle-of-long-island');
  const hint = page.getByRole('button', { name: 'Dismiss hint' });
  await expect(hint).toBeVisible();
  await page.getByRole('button', { name: 'Next event', exact: true }).tap();
  await expect(hint).toHaveCount(0, { timeout: 2000 });
});
