import {
  test,
  expect,
  baseUrl,
  contrastRatio,
  EFFECTIVE_BG,
  setTheme,
  quietFirstVisit,
} from './helpers.js';
import AxeBuilder from '@axe-core/playwright';
import { campaignData } from '../src/data/metrics.js';
import { events } from '../src/data/events.js';

// ---------------------------------------------------------------------------

test.describe('axe across every view and theme', () => {
  // The older suite scans three states, all of them light and all of them on
  // event 101. Two moderate violations — a heading level skipped in the data
  // view and a complementary landmark nested inside another — lived in the
  // gap between those scans and the rest of the app.
  const VIEWS = [
    ['welcome', ''],
    ['explore battle', '#/explore/3'],
    ['explore diplomatic', '#/explore/127'],
    ['explore military', '#/explore/7'],
    ['explore interlude', '#/explore/5'],
    // Boston's markers sit closest together, which is where WCAG 2.2's
    // target-size check (on below) would fail first on a phone.
    ['explore clustered', '#/explore/battle-of-bunker-hill'],
    ['data', '#/data'],
  ];

  for (const [width, height, device] of [[1440, 900, 'desktop'], [390, 844, 'mobile']]) {
    for (const dark of [false, true]) {
      for (const [name, hash] of VIEWS) {
        test(`${device} ${dark ? 'dark' : 'light'} — ${name}`, async ({ page }) => {
          await quietFirstVisit(page);
          // Scan with motion reduced. axe blends a half-faded badge against
          // whatever is behind it and reports a contrast failure no user ever
          // sees, so the page has to be at rest first — and waiting for it to
          // settle is a race the suite loses under four parallel workers
          // against one dev server. Reducing motion removes the thing being
          // waited on instead of racing it: the entry animations become short
          // crossfades and the marker's endless pulse stops. It changes no
          // colour, which is all this scan measures.
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.setViewportSize({ width, height });
          await page.goto(`${baseUrl}${hash}`, { waitUntil: 'domcontentloaded' });
          await setTheme(page, dark);
          await expect(page.locator('.app')).toBeVisible();
          // The explore route is a lazy chunk. Under load, "no animation is
          // running" is true before the card has mounted at all, and axe then
          // scans the crossfade it starts a moment later. Wait for the card.
          if (hash.startsWith('#/explore')) {
            await expect(page.locator('.event-card-title').first()).toBeVisible();
          }
          await expect
            .poll(() => page.evaluate(() => document
              .getAnimations()
              .filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)
              .length), { timeout: 15_000 })
            .toBe(0);

          // axe ships target-size (WCAG 2.2, SC 2.5.8) switched off; it is
          // the one automated check for a 2.2 criterion, so turn it on.
          const { violations } = await new AxeBuilder({ page })
            .options({ rules: { 'target-size': { enabled: true } } })
            .analyze();
          const found = violations.map(
            ({ id, impact, nodes }) => `${id} (${impact}) on ${nodes[0].target.join(' ')}`,
          );
          // Every impact level, not just serious and critical.
          expect(found).toEqual([]);
        });
      }
    }
  }
});

// A narrow window is not a phone: the touch rules, and the markers' grouping,
// only apply to a coarse pointer. The scans above never see them.
test.describe('axe on a touchscreen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  const scan = (page) => new AxeBuilder({ page })
    .options({ rules: { 'target-size': { enabled: true } } });
  // A marker cut off by the header or the sheet is off the visible map, and
  // dragging the map brings it back. Only what overlaps on the map counts.
  const real = (violations) => violations.flatMap(({ id, nodes }) => nodes
    .filter((node) => !(id === 'target-size'
      && node.target.join(' ').includes('.custom-marker')
      && node.any.flatMap((check) => check.relatedNodes)
        .every((other) => !other.target.join(' ').includes('.custom-marker'))))
    .map((node) => `${id} on ${node.target.join(' ')}`));

  for (const [name, hash] of [
    ['welcome', ''],
    ['data', '#/data'],
    ['explore', '#/explore/valley-forge-winter-encampment'],
    ['interlude', '#/explore/siege-of-yorktown'],
    ['marker list', '#/explore/battle-of-monmouth'],
  ]) {
    test(name, async ({ page }) => {
      await quietFirstVisit(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.goto(`${baseUrl}${hash}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.app')).toBeVisible();
      if (hash.startsWith('#/explore')) await expect(page.locator('.event-card-title').first()).toBeVisible();
      if (name === 'interlude') {
        await page.getByRole('button', { name: 'Next event' }).tap();
        await expect(page.locator('.data-interlude-card')).toBeVisible();
      }
      if (name === 'marker list') {
        await page.locator('.custom-marker [aria-haspopup="dialog"][aria-label^="Battle of Monmouth"]').tap();
        await expect(page.getByRole('dialog', { name: /events close together/ })).toBeVisible();
      }
      await page.waitForTimeout(1200);
      expect(real((await scan(page).analyze()).violations)).toEqual([]);
    });
  }

  test('no two markers crowd each other at any event', async ({ page }) => {
    test.setTimeout(180_000);
    await quietFirstVisit(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const event of events) {
      await page.goto(`${baseUrl}#/explore/${event.slug}`, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('.event-card-title').first()).toHaveText(event.title);
      await page.waitForTimeout(300);
      const { violations } = await scan(page).include('.map-container')
        .options({ runOnly: ['target-size'], rules: { 'target-size': { enabled: true } } }).analyze();
      expect(real(violations), event.slug).toEqual([]);
    }
  });

  test('every event at a shared marker can be opened from its list', async ({ page }) => {
    await quietFirstVisit(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${baseUrl}#/explore/battle-of-monmouth`, { waitUntil: 'domcontentloaded' });
    const shared = page.locator('.custom-marker [aria-haspopup="dialog"][aria-label^="Battle of Monmouth"]');
    await shared.tap();
    const list = page.getByRole('dialog', { name: /events close together/ });
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await shared.tap();
    await list.getByRole('button', { name: 'Battle of Trenton' }).tap();
    await expect(page.locator('.event-card-title').first()).toHaveText('Battle of Trenton');
    await expect(list).toHaveCount(0);

    // The map draws the story so far: each of those events once, alone or counted.
    const total = await page.locator('.custom-marker').evaluateAll((els) => els
      .reduce((n, el) => n + Number(el.querySelector('.marker-count')?.textContent ?? 1), 0));
    expect(total).toBe(events.findIndex((e) => e.slug === 'battle-of-trenton') + 1);
  });

  test('a shared marker still opens after the story moves on', async ({ page }) => {
    await quietFirstVisit(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${baseUrl}#/explore/battle-of-monmouth`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.event-card-title').first()).toHaveText('Battle of Monmouth');
    await page.getByRole('button', { name: 'Next event' }).tap();
    await expect(page.locator('.event-card-title').first()).not.toHaveText('Battle of Monmouth');
    await page.waitForTimeout(1200);
    // A group the active event isn't in: its marker is unchanged by the move.
    const title = await page.locator('.event-card-title').first().textContent();
    const idle = page.locator(`.custom-marker [aria-haspopup="dialog"]:not([aria-label^="${title}"])`);
    expect(await idle.count()).toBeGreaterThan(0);
    await idle.first().dispatchEvent('click');
    await expect(page.getByRole('dialog', { name: /events close together/ })).toBeVisible();
  });
});

test.describe('Charts from the keyboard', () => {
  for (const key of ['Enter', 'Space']) {
    test(`${key} opens the focused year in the story`, async ({ page }) => {
      await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
      const chart = page.getByRole('application', { name: /troops furnished by year/i });
      await expect(chart).toBeVisible();
      await page.waitForTimeout(1800);
      // Reached by Tab, as a keyboard reader reaches it, so the ring is judged too.
      for (let i = 0; i < 30 && !(await chart.evaluate((el) => el === document.activeElement)); i += 1) {
        await page.keyboard.press('Tab');
      }
      await expect(chart).toBeFocused();
      expect(await chart.evaluate((el) => getComputedStyle(el).outlineStyle), 'no focus ring').toBe('solid');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.recharts-tooltip-wrapper').first()).toContainText('1777');
      await page.keyboard.press(key);
      await expect(page).toHaveURL(/#\/explore\/battle-of-princeton$/);
    });
  }

  test('totals that leave out captured or Indigenous losses say so', async ({ page }) => {
    await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
    const chart = page.getByRole('region', { name: 'Casualties by Battle Chart' });
    await chart.scrollIntoViewIfNeeded();
    await expect(chart.locator('.casualty-excluded')).toHaveCount(3);
    const labels = await chart.locator('.casualty-excluded').allTextContents();
    expect(labels.sort()).toEqual(['excl. Indigenous losses', 'excl. ≈2,800 captured', 'excl. ≈6,000 captured']);
    await expect(chart.getByRole('table')).toContainText('155 (excludes ≈2,800 captured)');
  });
});

test.describe('Text contrast, measured rather than assumed', () => {
  // axe skips what it cannot resolve — anything over a gradient, and anything
  // Recharts draws — which is exactly where the failures were. This walks
  // every rendered text node instead.
  const SWEEP = `(effectiveBgSrc) => {
    const effectiveBg = eval(effectiveBgSrc);
    const parse = (s) => { const p = (s||'').match(/[\\d.]+/g); return p ? { rgb: p.slice(0,3).map(Number), a: p.length>3?Number(p[3]):1 } : null; };
    const out = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    let node;
    while ((node = walker.nextNode())) {
      const text = node.textContent.trim();
      if (!text) continue;
      const el = node.parentElement;
      if (!el || seen.has(el)) continue;
      seen.add(el);
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (Number(cs.opacity) < 0.95) continue;
      if (el.closest('.sr-only')) continue;
      const fg = parse(cs.color);
      if (!fg || fg.a < 0.95) continue;
      const size = parseFloat(cs.fontSize);
      const weight = Number(cs.fontWeight) || 400;
      const large = size >= 24 || (size >= 18.66 && weight >= 700);
      const { bg, imagery } = effectiveBg(el);
      out.push({
        text: text.slice(0, 40),
        sel: el.tagName.toLowerCase() + '.' + String(el.className).slice(0, 30),
        fg: cs.color, bg, imagery, need: large ? 3.0 : 4.5,
        disabled: Boolean(el.closest('[disabled], .leaflet-disabled, [aria-disabled="true"]')),
      });
    }
    return out;
  }`;

  for (const [name, hash] of [
    ['explore', '#/explore/127'],
    ['data', '#/data'],
    ['welcome', ''],
  ]) {
    for (const dark of [false, true]) {
      test(`${name} in ${dark ? 'dark' : 'light'} mode`, async ({ page }) => {
        await quietFirstVisit(page);
        await page.setViewportSize({ width: 1440, height: 1000 });
        await page.goto(`${baseUrl}${hash}`, { waitUntil: 'domcontentloaded' });
        await setTheme(page, dark);
        await expect(page.locator('.app')).toBeVisible();
        await page.waitForTimeout(1200);

        const samples = await page.evaluate(
          ([sweepSrc, bgSrc]) => eval(sweepSrc)(bgSrc),
          [SWEEP, EFFECTIVE_BG],
        );
        expect(samples.length, 'nothing was measured').toBeGreaterThan(5);

        const failures = samples
          // Anything over a gradient or image: the declared colours do not
          // describe what is rendered, so a computed ratio here is fiction.
          // These were verified separately by sampling rendered pixels — the
          // welcome stat labels measure 12.6:1, the theme glyph 10.7:1.
          .filter((s) => !s.imagery)
          // A control at the end of its range. WCAG 1.4.3 exempts inactive
          // controls, and the app deliberately dims rather than hides them.
          .filter((s) => !s.disabled)
          .map((s) => ({ ...s, got: contrastRatio(s.fg, s.bg) }))
          .filter((s) => s.got + 0.001 < s.need)
          .map((s) => `${s.got.toFixed(2)}:1 (need ${s.need}) "${s.text}" ${s.sel} — ${s.fg} on ${s.bg}`);

        expect(failures).toEqual([]);
      });
    }
  }
});

test.describe('Charts', () => {
  // Every series was painted in its light-theme hue whatever the theme, so in
  // dark mode the navy area sat on near-black at 1.15:1 — not a contrast nit
  // but an unreadable chart.
  for (const dark of [false, true]) {
    test(`series marks clear the graphic threshold in ${dark ? 'dark' : 'light'} mode`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
      await setTheme(page, dark);
      await expect(page.getByRole('heading', { name: 'War in Numbers' })).toBeVisible();
      await expect(page.locator('.recharts-area').first()).toBeVisible();

      const marks = await page.evaluate((bgSrc) => {
        const effectiveBg = eval(bgSrc);
        const seen = new Map();
        const nodes = document.querySelectorAll(
          '.recharts-area-curve, .recharts-line-curve, .recharts-bar-rectangle path',
        );
        for (const n of nodes) {
          const stroke = n.getAttribute('stroke');
          const fill = n.getAttribute('fill');
          const colour = (stroke && stroke !== 'none' ? stroke : fill) || '';
          // Gradient and pattern fills are resolved elsewhere; the stroke is
          // what carries the line, and a hatch keeps its base colour.
          if (!colour.startsWith('#')) continue;
          const host = n.closest('.chart-container');
          if (!host) continue;
          seen.set(colour, effectiveBg(host).bg);
        }
        return [...seen.entries()];
      }, EFFECTIVE_BG);

      expect(marks.length, 'no series marks found').toBeGreaterThan(1);
      const weak = marks
        .map(([hue, bg]) => ({ hue, bg, got: contrastRatio(hue, bg) }))
        // WCAG 1.4.11: a graphic that carries meaning needs 3:1.
        .filter((m) => m.got < 3)
        .map((m) => `${m.hue} on ${m.bg} = ${m.got.toFixed(2)}:1`);
      expect(weak).toEqual([]);
    });
  }

  // Recharts paints legend labels in the series colour by default, which is
  // what dragged the gold to 2.41:1 as text while it was perfectly legible as
  // a line. The label takes body ink and the swatch carries the colour.
  for (const dark of [false, true]) {
    test(`legend labels are readable in ${dark ? 'dark' : 'light'} mode`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
      await setTheme(page, dark);
      await expect(page.locator('.recharts-legend-item-text').first()).toBeVisible();

      const labels = await page.locator('.recharts-legend-item-text').evaluateAll((els, bgSrc) => {
        const effectiveBg = eval(bgSrc);
        return els.map((el) => {
          // Recharts leaves the series colour on this wrapper and the
          // formatter's node sits inside it. Measuring the wrapper reports a
          // colour no glyph is ever painted in.
          const painted = el.querySelector('*') ?? el;
          return {
            text: painted.textContent.trim(),
            fg: getComputedStyle(painted).color,
            bg: effectiveBg(painted).bg,
          };
        });
      }, EFFECTIVE_BG);

      expect(labels.length).toBeGreaterThan(2);
      const weak = labels
        .map((l) => ({ ...l, got: contrastRatio(l.fg, l.bg) }))
        .filter((l) => l.got < 4.5)
        .map((l) => `"${l.text}" ${l.got.toFixed(2)}:1 (${l.fg} on ${l.bg})`);
      expect(weak).toEqual([]);
    });
  }

  // Red and green collapse under deuteranopia, and the dark trio's gold and
  // red sit close after simulation. Every chart therefore says it twice.
  test('series are distinguishable without colour', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.recharts-area-curve').first()).toBeVisible();

    // One of the two stacked areas is dashed.
    const areaDashes = await page.locator('.recharts-area-curve')
      .evaluateAll((els) => els.map((el) => el.getAttribute('stroke-dasharray')));
    expect(areaDashes.filter(Boolean).length, 'no dashed area series').toBeGreaterThan(0);
    expect(areaDashes.filter((d) => !d).length, 'no solid area series').toBeGreaterThan(0);

    // One of the two trade lines is dashed.
    const lineDashes = await page.locator('.recharts-line-curve')
      .evaluateAll((els) => els.map((el) => el.getAttribute('stroke-dasharray')));
    expect(lineDashes.filter(Boolean).length, 'no dashed line series').toBeGreaterThan(0);

    // The Crown's casualty bars are hatched, the American ones solid. Scoped and scrolled:
    // `.recharts-bar-rectangle` also matches the campaign timeline at the top
    // of the page, and the casualties chart does not render until it is near
    // the viewport — so an unscoped query returns the wrong chart's bars.
    const casualties = page.getByRole('region', { name: 'Casualties by Battle Chart' });
    await casualties.scrollIntoViewIfNeeded();
    await expect(casualties.locator('.recharts-bar-rectangle').first()).toBeVisible();
    const barFills = await casualties.locator('.recharts-bar-rectangle path')
      .evaluateAll((els) => [...new Set(els.map((el) => el.getAttribute('fill')))]);
    const hatched = barFills.filter((f) => String(f).startsWith('url('));
    expect(hatched.length, 'the Crown bars are not hatched').toBe(1);
    expect(barFills.length - hatched.length, 'no solid series beside the hatch').toBe(1);
    // The fill has to resolve: a missing pattern paints nothing.
    expect(await page.locator(`pattern${hatched[0].slice(4, -1)}`).count()).toBe(1);

    // Each campaign bar says its region in words.
    const campaigns = page.getByRole('region', { name: 'Military Campaigns Timeline' });
    await campaigns.scrollIntoViewIfNeeded();
    await expect(campaigns.locator('.campaign-region')).toHaveCount(campaignData.length);
  });

  // An SVG in a labelled region announces that a chart exists and then offers
  // nothing. These carry the numbers behind it.
  test('each chart has a data table for readers who cannot see it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'War in Numbers' })).toBeVisible();

    const tables = page.locator('table.sr-only');
    await expect(tables).toHaveCount(4);

    // Real content, with headers a screen reader can navigate by.
    const shapes = await tables.evaluateAll((els) => els.map((t) => ({
      caption: t.querySelector('caption')?.textContent ?? '',
      colHeaders: t.querySelectorAll('thead th[scope="col"]').length,
      rowHeaders: t.querySelectorAll('tbody th[scope="row"]').length,
      rows: t.querySelectorAll('tbody tr').length,
      paints: t.getBoundingClientRect().height > 0 && getComputedStyle(t).clipPath === 'none',
      clickable: getComputedStyle(t).pointerEvents !== 'none',
    })));

    for (const s of shapes) {
      expect(s.caption.length, 'table has no caption').toBeGreaterThan(5);
      expect(s.colHeaders).toBeGreaterThan(1);
      expect(s.rowHeaders).toBe(s.rows);
      expect(s.rows).toBeGreaterThan(3);
      expect(s.paints, `"${s.caption}" is painted on screen`).toBe(false);
      // A display:table ignores the 1px width, so these are full-size boxes
      // positioned over the chart. Without pointer-events:none they swallow
      // clicks meant for a bar.
      expect(s.clickable, `"${s.caption}" can intercept pointer events`).toBe(false);
    }

    // Spot-check one number against the chart it describes.
    await expect(page.getByRole('table', { name: /casualties by battle/i }))
      .toContainText('Bunker Hill');
  });
});

test.describe('Focus', () => {
  // The ring was `2px solid currentColor` — the button's own text colour,
  // chosen to contrast with the button and saying nothing about the page it is
  // drawn on. On an active filter chip in light mode that was white on
  // parchment, 1.14:1; on the dark view toggle, navy on the dark header,
  // 1.23:1. A keyboard user simply lost the cursor.
  for (const dark of [false, true]) {
    test(`the focus ring is visible in ${dark ? 'dark' : 'light'} mode`, async ({ page }) => {
      await quietFirstVisit(page);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${baseUrl}#/explore/5`, { waitUntil: 'domcontentloaded' });
      await setTheme(page, dark);
      await page.getByRole('button', { name: 'Filter' }).click();
      await expect(page.locator('.filters-panel')).toBeVisible();
      // Chrome only matches :focus-visible on a programmatic focus() when the
      // last input was a keyboard, and we just clicked.
      await page.keyboard.press('Tab');

      const rings = await page.evaluate(async (bgSrc) => {
        const effectiveBg = eval(bgSrc);
        const out = [];
        const selectors = [
          '.explore-btn', '.filter-btn', '.filter-btn.active', '.filter-preset-chip',
          '.speed-indicator', '.view-toggle button.active', '.mode-toggle',
        ];
        for (const sel of selectors) {
          const el = document.querySelector(sel);
          if (!el) continue;
          el.focus();
          // Style recalc has to run, and the ring transitions in.
          for (let i = 0; i < 30; i += 1) {
            await new Promise((r) => requestAnimationFrame(r));
          }
          const cs = getComputedStyle(el);
          out.push({
            sel,
            style: cs.outlineStyle,
            width: parseFloat(cs.outlineWidth),
            colour: cs.outlineColor,
            // The ring sits outside the button, on whatever is behind it.
            against: effectiveBg(el.parentElement).bg,
          });
        }
        return out;
      }, EFFECTIVE_BG);

      expect(rings.length).toBeGreaterThan(4);
      const invisible = rings
        .map((r) => ({ ...r, got: contrastRatio(r.colour, r.against) }))
        .filter((r) => r.style === 'none' || r.width < 1 || r.got < 3)
        .map((r) => `${r.sel}: ${r.style} ${r.width}px ${r.colour} on ${r.against} = ${r.got.toFixed(2)}:1`);
      expect(invisible).toEqual([]);
    });
  }
});

test.describe('Colour is never the only signal', () => {
  // Include specific outcomes alongside the two broad colour categories.
  const SIDE_IN_NAME = /((American|British|Franco-American|Patriot|French strategic|British tactical) victory|Patriot capture|Spanish-led coalition|American side|British side)$/;

  test('a map marker says which side it belongs to', async ({ page }) => {
    await page.goto(`${baseUrl}#/explore/5`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.custom-marker [role="button"]').first()).toBeVisible();

    const labels = await page.locator('.custom-marker [role="button"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));

    expect(labels.length).toBeGreaterThan(2);
    const silent = labels.filter((l) => !SIDE_IN_NAME.test(l || ''));
    expect(silent, 'markers with no side in their name').toEqual([]);
    // Both sides are actually represented by this point in the story.
    expect(labels.some((l) => /American (victory|side)$/.test(l))).toBe(true);
    expect(labels.some((l) => /British (victory|side)$/.test(l))).toBe(true);
  });

  test('markers describe outcomes without inferring territorial control', async ({ page }) => {
    await page.goto(`${baseUrl}#/explore/treaty-of-paris-signed`, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.custom-marker [role="button"]').first()).toBeVisible();

    const labels = await page.locator('.custom-marker [role="button"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));

    expect(labels.filter((l) => /-held/.test(l || ''))).toEqual([]);
    expect(labels).toContain('Treaty of Paris Signed, 1783, American side');
    expect(labels).toContain('British Surrender at Saratoga, 1777, American victory');
    expect(labels).toContain('Battle of Monmouth, 1778, Inconclusive, American side');
    expect(labels).toContain('Battle of Eutaw Springs, 1781, British tactical victory');
    expect(labels).toContain('Siege of Yorktown, 1781, Franco-American victory');
    expect(labels).toContain('Spanish Gulf Campaign Culminates at Pensacola, 1781, Spanish-led coalition');
  });

  test('the Chesapeake marker and card credit the French fleet', async ({ page }) => {
    await page.goto(`${baseUrl}#/explore/battle-of-the-chesapeake`, { waitUntil: 'domcontentloaded' });
    const result = 'French strategic victory';
    await expect(page.getByRole('button', {
      name: `Battle of the Chesapeake, 1781, ${result}`, exact: true,
    })).toBeAttached();
    await expect(page.locator('.event-card-outcome')).toHaveText(result);
  });

  test('the Yorktown comparison credits both allies', async ({ page }) => {
    await page.goto(`${baseUrl}#/data`, { waitUntil: 'domcontentloaded' });
    await page.locator('.battle-select').selectOption({ label: 'Siege of Yorktown (1781)' });
    await expect(page.locator('.outcome-badge')).toHaveText('Franco-American victory');
  });

  // The four event types are told apart by a symbol as well as a hue — red and
  // green are the pairing deuteranopia flattens, and these two are `battle`
  // and `military`.
  test('event type is carried by a symbol, not only a colour', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}#/explore/5`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Filter' }).click();

    const chips = page.locator('.filter-btn');
    await expect(chips).toHaveCount(4);
    const shapes = await chips.evaluateAll((els) => els.map((el) => {
      const svg = el.querySelector('.filter-icon svg');
      return svg ? svg.innerHTML.replace(/\s+/g, '') : null;
    }));
    expect(shapes.filter(Boolean)).toHaveLength(4);
    // Four distinct glyphs, not one glyph in four colours.
    expect(new Set(shapes).size).toBe(4);
  });
});
