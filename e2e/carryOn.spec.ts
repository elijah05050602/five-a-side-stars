import { expect, test, type Page } from '@playwright/test';

type W = Window & { __match?: { sim: { phase: string; half: number; clock: number; score: number[]; config: { halfSeconds: number }; teamOf: (s: number) => { info: object }[]; goals: object[] } } };
const ready = (page: Page) => expect.poll(() => page.evaluate(() => !!(window as W).__match)).toBe(true);
/** Close the tab as a player would, and wait until it has really gone (the last save happens on the way out). */
const closeTab = async (page: Page) => { const gone = page.waitForEvent('close'); await page.close({ runBeforeUnload: true }); await gone; };
const endWith = (page: Page, h: number, a: number) => page.evaluate(([x, y]) => {
  const s = (window as W).__match!.sim; s.score[0] = x; s.score[1] = y; s.phase = 'play'; s.half = 2; s.clock = s.config.halfSeconds * 2 - 0.2;
}, [h, a]);

test('a cup final survives a closed tab, twice, and counts once', async ({ page, context }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?debug');
  await page.getByText('Skip tutorial').click();
  await page.locator('#m-cup').click();
  await page.locator('#s-go').click();
  await page.locator('#c-play').click();
  await ready(page);
  await endWith(page, 2, 0);
  await page.locator('#ov-finish').click();
  await page.locator('#r-cup').click();
  await page.evaluate(() => { delete (window as W).__match; });
  await page.locator('#c-play').click();
  await ready(page);
  // 3-1 up in the second half of the final, and the tab is closed.
  await page.evaluate(() => {
    const s = (window as W).__match!.sim;
    s.goals = [0, 0, 1, 0].map((side, i) => ({ side, scorer: s.teamOf(side)[4].info, minute: 5 + i, ownGoal: false }));
    s.score[0] = 3; s.score[1] = 1; s.half = 2; s.clock = s.config.halfSeconds * 1.5;
  });
  await closeTab(page);

  let next = await context.newPage();
  next.on('pageerror', (e) => errors.push(String(e)));
  await next.goto('/?debug');
  const carryOn = next.locator('#m-resume');
  await expect(carryOn).toContainText('Cup final · 2nd half');
  await expect(carryOn).toContainText('3 – 1');
  // Starting something else asks first, and Esc leaves everything as it was.
  await next.locator('#m-play').click();
  await next.locator('#s-go').click();
  await expect(next.locator('.pop[open] h2')).toHaveText('Carry on your match?');
  await next.keyboard.press('Escape');
  await expect(next.locator('.pop[open]')).toHaveCount(0);
  await next.locator('#s-go').click();
  await next.getByRole('button', { name: 'Carry on', exact: true }).click();
  await ready(next);
  await expect(next.locator('#sb-h')).toHaveText('3');
  await expect(next.locator('#sb-a')).toHaveText('1');
  await expect(next.locator('#sb-half')).toHaveText('2nd half');
  // Closed again after the final whistle, before the result was recorded.
  await endWith(next, 3, 1);
  await expect.poll(() => next.evaluate(() => (window as W).__match!.sim.phase)).toBe('fulltime');
  await closeTab(next);

  next = await context.newPage();
  next.on('pageerror', (e) => errors.push(String(e)));
  await next.goto('/?debug');
  await next.locator('#m-resume').click();
  const ceremony = next.locator('#ceremony:not([hidden])');
  await expect(ceremony).toBeVisible();
  await ceremony.click();
  await next.locator('#ov-finish').click();
  await expect(next.locator('.goals-list li')).toHaveCount(4);
  await next.locator('#r-cup').click();
  await expect(next.locator('.trophy-card')).toContainText('are the champions!');
  await next.reload();
  await expect(next.locator('#ui h1').first()).toContainText('GOAL');
  await expect(next.locator('#m-resume')).toHaveCount(0);
  const played = await next.evaluate(() => JSON.parse(localStorage.getItem('five-a-side-stars:v1')!).progress);
  expect(played).toMatchObject({ played: 2, won: 2, trophies: 1 });
  expect(errors).toEqual([]);
});

test('quitting a match gives it up', async ({ page }) => {
  await page.goto('/?debug');
  await page.getByText('Skip tutorial').click();
  await page.locator('#m-play').click();
  await page.locator('#s-go').click();
  await ready(page);
  await page.evaluate(() => { const s = (window as W).__match!.sim; s.clock = 10; s.phase = 'play'; });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('five-a-side-stars:v1:match') !== null), { timeout: 60_000 }).toBe(true);
  await page.keyboard.press('Escape');
  await page.locator('#ov-quit').click();
  // A "really quit?" question may come first.
  const sure = page.locator('.pop[open] .btn-danger, .pop[open] .btn-primary');
  if (await sure.count()) await sure.first().click();
  await expect(page.locator('#ui h1').first()).toContainText('GOAL');
  await expect(page.locator('#m-resume')).toHaveCount(0);
});
