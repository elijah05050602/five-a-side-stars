import { expect, test } from '@playwright/test';

/** Things that only go wrong on a phone. `?debug` exposes the running match (see smoke.spec.ts). */
test.use({ hasTouch: true, isMobile: true });

type Spot = { x: number; y: number; z: number };
type PhoneWindow = Window & { __match?: {
  camera: { position: { constructor: new (x: number, y: number, z: number) => { project(c: unknown): Spot } } };
  hud: { say(text: string): void };
  sim: { phase: string; clock: number; drill: unknown; ball: { owner: unknown }; teamOf(side: number): { isKeeper: boolean; home: { x: number; z: number } }[] };
} };

for (const [name, viewport] of [['upright', { width: 390, height: 844 }], ['sideways', { width: 667, height: 375 }]] as const) {
  test.describe(`on a phone held ${name}`, () => {
    test.use({ viewport });

    test('the passing game shows every team-mate, clear of the buttons', async ({ page }) => {
      await page.goto('/?debug');
      await page.getByText('Skip').first().click();
      await page.locator('#m-train').click();
      await page.locator('[data-drill="passing"]').click();
      await page.locator('#s-go').click();
      const hidden = () => page.evaluate(() => {
        const m = (window as unknown as PhoneWindow).__match;
        if (!m?.sim.drill) return ['not started'];
        const V = m.camera.position.constructor;
        const boxes = [...document.querySelectorAll('.hud .joystick, .hud .abtn')].map((e) => e.getBoundingClientRect());
        return m.sim.teamOf(0).flatMap((p, i) => [0, 1].filter((y) => {
          const at = new V(p.home.x, y, p.home.z).project(m.camera);
          const x = (at.x / 2 + 0.5) * innerWidth, top = (0.5 - at.y / 2) * innerHeight;
          return x < 0 || x > innerWidth || top < 0 || top > innerHeight || boxes.some((r) => x > r.left && x < r.right && top > r.top && top < r.bottom);
        }).map((y) => `player ${i} at height ${y}`));
      });
      await expect.poll(hidden).toEqual([]);
    });

    test('the commentary leaves the Tackle tip in sight', async ({ page }) => {
      await page.goto('/?debug');
      await page.getByText('Skip').first().click();
      await page.locator('#m-play').click();
      await page.locator('#s-go').click();
      await expect.poll(() => page.evaluate(() => !!(window as unknown as PhoneWindow).__match)).toBe(true);
      const gap = () => page.evaluate(() => {
        const m = (window as unknown as PhoneWindow).__match!;
        m.sim.phase = 'play';
        m.sim.clock = 1;
        m.sim.ball.owner = m.sim.teamOf(1).find((p) => !p.isKeeper);
        const tip = document.querySelector('#hud-tip')!, bubble = document.querySelector('#hud-comm')!;
        if (!tip.textContent?.includes('Tackle')) return -1;
        m.hud.say('What a lovely day for football, everybody!');
        return bubble.getBoundingClientRect().top - tip.getBoundingClientRect().bottom;
      });
      await expect.poll(gap).toBeGreaterThanOrEqual(0);
    });
  });
}

test('a rematch on another level after a quick match leaves the league on Starter', async ({ page }) => {
  await page.goto('/?debug');
  await page.getByText('Skip').first().click();
  await page.locator('#m-league').click();
  await page.locator('[data-diff="starter"]').click();
  await page.locator('#s-go').click();
  await expect(page.locator('[data-season-help="1"]')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await page.locator('#m-play').click();
  await page.locator('[data-diff="starter"]').click();
  await page.locator('#s-go').click();
  type EndWindow = Window & { __match?: { sim: { phase: string; score: [number, number]; half: number; clock: number; config: { halfSeconds: number; assist: boolean } } } };
  const assist = () => page.evaluate(() => (window as unknown as EndWindow).__match?.sim.config.assist);
  await expect.poll(assist).toBe(true);
  await page.evaluate(() => {
    const s = (window as unknown as EndWindow).__match!.sim;
    s.score = [5, 0]; s.half = 2; s.phase = 'play'; s.clock = s.config.halfSeconds * 2;
  });
  await page.locator('#ov-finish').click();
  await page.locator('#r-offer').click();
  await expect.poll(assist).toBe(false);
  await page.reload();
  await page.locator('#m-league').click();
  await expect(page.locator('[data-season-help="1"]')).toHaveAttribute('aria-pressed', 'true');
});
