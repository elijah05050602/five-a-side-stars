import { expect, test } from '@playwright/test';

/** Two players on one keyboard, on the same team. `?debug` exposes the running match (see smoke.spec.ts). */
test('two players on one team each steer their own player against the computer', async ({ page }) => {
  const errors: string[] = [];
  const heading = page.locator('#ui h1').first();
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?debug');
  await page.getByText('Skip tutorial').click();
  await expect(heading).toContainText('GOAL');
  await page.locator('#m-play').click();
  await expect(heading).toHaveText('Match Setup');
  await page.getByRole('button', { name: '2 players, same team' }).click();
  await expect(page.locator('.setup')).toContainText('Play together against the computer');
  await expect(page.locator('.setup')).toContainText('Opponent (computer)');
  await page.locator('#s-go').click();
  await expect.poll(() => page.evaluate(() => document.body.classList.contains('in-match'))).toBe(true);
  type P = { side: number; id: string; pos: { x: number; z: number } };
  type CoopWindow = Window & { __match: { sim: { phase: string; controlled: P; controlled2: P; players: P[] } } };
  const look = () => page.evaluate(() => {
    const s = (window as unknown as CoopWindow).__match.sim;
    return { one: { side: s.controlled.side, id: s.controlled.id }, two: { side: s.controlled2.side, id: s.controlled2.id, z: s.controlled2.pos.z } };
  });
  const before = await look();
  expect([before.one.side, before.two.side]).toEqual([0, 0]);
  expect(before.one.id).not.toBe(before.two.id);
  await expect(page.locator('#hud-player')).toContainText('P1');
  await expect(page.locator('#hud-player-2')).toContainText('P2');
  // At the kick-off player 1 stands on the ball, and player 2 can already run about with the arrow keys.
  await page.keyboard.down('ArrowDown');
  await expect.poll(async () => (await look()).two.z).toBeGreaterThan(before.two.z + 0.5);
  await page.keyboard.up('ArrowDown');
  // They share one bench, so the pause card has one subs button at most.
  await page.keyboard.press('Escape');
  await expect(page.locator('#overlay:not([hidden]) h2')).toHaveText('Paused');
  await expect(page.locator('#overlay')).toContainText('You are on the same team');
  expect(await page.locator('#overlay [data-subs]').count()).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test('two players share a league season, and the choice is still there for the next match', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?debug');
  await page.getByText('Skip tutorial').click();
  await page.locator('#m-league').click();
  await page.locator('#s-go').click();
  await expect(page.locator('#l-play')).toBeVisible();
  await page.getByRole('button', { name: '2 players, same team' }).click();
  await expect(page.locator('[data-season-keys]')).toBeVisible();
  await page.locator('#l-play').click();
  type SeasonWindow = Window & { __match?: { sim: { coop: boolean; half: number; clock: number; phase: string; config: { halfSeconds: number } } } };
  await expect.poll(() => page.evaluate(() => (window as unknown as SeasonWindow).__match?.sim.coop)).toBe(true);
  // Jump to the final whistle: the result counts, and the league still has both players in.
  await page.evaluate(() => {
    const s = (window as unknown as SeasonWindow).__match!.sim;
    s.half = 2; s.phase = 'play'; s.clock = s.config.halfSeconds * 2;
  });
  await page.locator('#overlay .btn-primary').click();
  await page.locator('#r-league').click();
  await expect(page.locator('.next-card')).toContainText('Round 2');
  await expect(page.locator('[data-season-players="2"]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await page.locator('#m-league').click();
  await expect(page.locator('[data-season-players="2"]')).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('two players on one team keep playing together in a rematch, and Just Right follows them', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/?debug');
  await page.getByText('Skip tutorial').click();
  await page.locator('#m-play').click();
  await page.getByRole('button', { name: '2 players, same team' }).click();
  await expect(page.locator('[data-diff="fair"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#s-go').click();
  type TeamWindow = Window & { __match?: { sim: { coop: boolean; half: number; clock: number; phase: string; score: [number, number]; config: { halfSeconds: number; cpuLevel?: number; away: { name: string } } } } };
  const now = () => page.evaluate(() => { const s = (window as unknown as TeamWindow).__match!.sim; return { coop: s.coop, level: s.config.cpuLevel, away: s.config.away.name }; });
  await expect.poll(() => page.evaluate(() => (window as unknown as TeamWindow).__match?.sim.coop)).toBe(true);
  const first = await now();
  await page.evaluate(() => {
    const s = (window as unknown as TeamWindow).__match!.sim;
    s.score = [2, 0]; s.half = 2; s.phase = 'play'; s.clock = s.config.halfSeconds * 2;
  });
  await page.locator('#ov-finish').click();
  await page.locator('#r-again').click();
  await expect.poll(() => page.evaluate(() => document.body.classList.contains('in-match'))).toBe(true);
  const second = await now();
  expect(second).toMatchObject({ coop: true, away: first.away });
  expect(second.level!).toBeGreaterThan(first.level!);
  expect(errors).toEqual([]);
});
