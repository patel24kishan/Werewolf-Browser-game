import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Animation A3: the dealt card's arrival. Right after the A2 deal countdown
 * ("Dealing the cards", 3.5 s) closes, the face-down card on the card screen
 * flies in once per deal: the wrapper around RoleCard gets `card-arrive`
 * (`data-arrive` "full" | "reduced"), a 600 ms CSS animation from
 * translateY(-110vh) rotate(-14deg) to rest with a small overshoot and a fading
 * shadow (::after). Reduced motion: a 200 ms opacity fade only. A phone that
 * loads after the window (a refresh) shows the card at rest, no arrival.
 *
 * Motion is sampled inside the page every animation frame (see
 * `installRecorder`), so the assertions do not depend on Playwright round trips.
 */

const EVIDENCE = 'production/qa/evidence/anim-a3';
const DEAL = 'Dealing the cards';
/** 0.5 s lead-in + 3 × 1 s numbers (DEAL_COUNTDOWN). */
const WINDOW_MS = 3500;
/** The arrival's length (`.card-arrive` in globals.css). */
const ARRIVE_MS = 600;

// ---- Room helpers (as in deal-countdown.spec.ts) ----

async function newPhone(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize({ width: 390, height: 844 });
  return page;
}

async function joinAs(context: BrowserContext, code: string, name: string): Promise<Page> {
  const page = await newPhone(context);
  await page.goto(`/join?code=${code}`);
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Join the village' }).click();
  await expect(page.getByRole('heading', { name: 'Waiting for the village' })).toBeVisible();
  await page.getByRole('button', { name: "I'm ready" }).click();
  return page;
}

/**
 * A 5-player room in the lobby, everyone ready, Start enabled (not dealt yet).
 * Moderating: five players join. Playing (`hostName`): the host plays and four join.
 */
async function readyLobby(
  context: BrowserContext,
  hostName?: string,
): Promise<{ host: Page; code: string; phones: Record<string, Page> }> {
  const host = await newPhone(context);
  await host.goto('/');
  await host.getByRole('button', { name: 'Create session' }).click();
  await expect(host).toHaveURL(/\/host\?code=[A-Z0-9]{4}$/);
  const code = new URL(host.url()).searchParams.get('code')!;
  if (hostName) {
    await host.getByRole('radio', { name: /Playing/ }).check();
    await host.getByLabel('Your name').fill(hostName);
  }
  await host.getByRole('button', { name: 'Next: choose players & cards' }).click();
  for (let i = 0; i < 3; i++) await host.getByRole('button', { name: 'Fewer players' }).click();
  await host.getByRole('button', { name: 'Next: review deck' }).click();
  await host.getByRole('button', { name: 'Looks good' }).click();
  await expect(host.getByRole('heading', { name: 'Lobby' })).toBeVisible();
  const names = hostName ? ['Asha', 'Ben', 'Chloé', 'Dev'] : ['Asha', 'Ben', 'Chloé', 'Dev', 'Farah'];
  const phones: Record<string, Page> = {};
  for (const n of names) phones[n] = await joinAs(context, code, n);
  await expect(host.getByRole('button', { name: /^Start/ })).toBeEnabled();
  return { host, code, phones };
}

const start = (host: Page) => host.getByRole('button', { name: /^Start/ }).click();
const dealDialog = (p: Page) => p.getByRole('dialog', { name: DEAL });
/** The card button by CSS (its label changes with the face). */
const cardBtn = (p: Page) => p.locator('.rcard__btn');
/** The wrapper around RoleCard (the element that carries `card-arrive`). */
const wrapper = (p: Page) => p.locator('.cardscreen > :first-child');

// ---- In-page motion recorder ----

interface Anim {
  name: string;
  state: string;
  time: number | null;
  pseudo: string | null;
}
interface Frame {
  /** ms since the trigger. */
  t: number;
  cls: boolean;
  arrive: string | null;
  /** The wrapper's computed transform: matrix a, b and the translation. */
  a: number;
  b: number;
  tx: number;
  ty: number;
  /** Rotation in degrees from the matrix. */
  deg: number;
  opacity: number;
  /** The card button's bounding box (includes the wrapper's transform). */
  top: number;
  left: number;
  width: number;
  height: number;
  scrollW: number;
  scrollH: number;
  clientW: number;
  clientH: number;
  scrollX: number;
  scrollY: number;
  anims: Anim[];
}
interface Rec {
  mode: 'live' | 'load';
  start: number | null;
  done: boolean;
  dialogSeen: boolean;
  dialogGoneAt: number | null;
  frames: Frame[];
}

/**
 * Records the card every animation frame for 1.2 s from a trigger: "live", the
 * moment `.card-arrive` appears; "load", the moment the card button first
 * appears (a reload). Also notes when the deal countdown dialog went away.
 * Self-contained: it runs in the page (evaluate or addInitScript).
 */
function installRecorder(mode: 'live' | 'load'): void {
  const w = window as unknown as { __rec: Rec };
  const rec: Rec = { mode, start: null, done: false, dialogSeen: false, dialogGoneAt: null, frames: [] };
  w.__rec = rec;
  const DUR = 1200;
  const snap = (): Frame => {
    const wrap = document.querySelector('.cardscreen')?.firstElementChild as HTMLElement | null | undefined;
    const btn = document.querySelector('.rcard__btn');
    const cs = wrap ? getComputedStyle(wrap) : null;
    const tf = cs?.transform ?? 'none';
    const m = tf === 'none' ? new DOMMatrix() : new DOMMatrix(tf);
    const r = btn?.getBoundingClientRect();
    const se = document.scrollingElement as HTMLElement;
    const anims: Anim[] = wrap
      ? wrap.getAnimations({ subtree: true }).map((an) => ({
          name: (an as CSSAnimation).animationName ?? an.id,
          state: an.playState,
          time: an.currentTime === null ? null : Number(an.currentTime),
          pseudo: (an.effect as KeyframeEffect | null)?.pseudoElement ?? null,
        }))
      : [];
    return {
      t: performance.now() - (rec.start ?? performance.now()),
      cls: !!wrap?.classList.contains('card-arrive'),
      arrive: wrap?.getAttribute('data-arrive') ?? null,
      a: m.a,
      b: m.b,
      tx: m.e,
      ty: m.f,
      deg: (Math.atan2(m.b, m.a) * 180) / Math.PI,
      opacity: cs ? Number(cs.opacity) : NaN,
      top: r?.top ?? NaN,
      left: r?.left ?? NaN,
      width: r?.width ?? NaN,
      height: r?.height ?? NaN,
      scrollW: se.scrollWidth,
      scrollH: se.scrollHeight,
      clientW: se.clientWidth,
      clientH: se.clientHeight,
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      anims,
    };
  };
  const loop = () => {
    rec.frames.push(snap());
    if (performance.now() - (rec.start as number) < DUR) requestAnimationFrame(loop);
    else rec.done = true;
  };
  const check = () => {
    const dialog = document.querySelector('[data-testid="synced-countdown"][aria-label="Dealing the cards"]');
    if (dialog) rec.dialogSeen = true;
    else if (rec.dialogSeen && rec.dialogGoneAt === null) rec.dialogGoneAt = performance.now();
    if (rec.start !== null) return;
    const trigger = mode === 'live' ? document.querySelector('.card-arrive') : document.querySelector('.rcard__btn');
    if (!trigger) return;
    rec.start = performance.now();
    rec.frames.push(snap());
    requestAnimationFrame(loop);
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  check();
}

/** Waits for the recorder to finish and returns what it saw. */
async function recording(p: Page): Promise<Rec> {
  await p.waitForFunction(() => (window as unknown as { __rec?: Rec }).__rec?.done === true, null, { timeout: 15_000 });
  return p.evaluate(() => (window as unknown as { __rec: Rec }).__rec);
}

/** The recorded frame closest to `t` ms. */
function at(frames: Frame[], t: number): Frame {
  return frames.reduce((best, f) => (Math.abs(f.t - t) < Math.abs(best.t - t) ? f : best));
}

const isRest = (f: Frame) => Math.abs(f.a - 1) < 0.001 && Math.abs(f.b) < 0.001 && Math.abs(f.tx) < 0.5 && Math.abs(f.ty) < 0.5;

/** Reloads `p` after the deal window and records the card from its first appearance. */
async function reloadAndRecord(p: Page, dealtAt: number): Promise<Rec> {
  await p.waitForTimeout(Math.max(0, WINDOW_MS + 1000 - (Date.now() - dealtAt)));
  await p.addInitScript(installRecorder, 'load' as const);
  await p.reload();
  await expect(cardBtn(p)).toBeVisible();
  return recording(p);
}

/** Pauses every animation under the wrapper at `ms` (a deterministic frame). */
const pauseAt = (p: Page, ms: number) =>
  p.evaluate((t) => {
    const el = document.querySelector('.card-arrive') as HTMLElement;
    const anims = el.getAnimations({ subtree: true });
    for (const a of anims) {
      a.pause();
      a.currentTime = t;
    }
    return anims.map((a) => (a as CSSAnimation).animationName);
  }, ms);

const resume = (p: Page) =>
  p.evaluate(() => {
    for (const a of (document.querySelector('.card-arrive') as HTMLElement).getAnimations({ subtree: true })) a.play();
  });

/** Live-mode recorder installed on the current document (it stays up for the in-app screen change). */
const recordLive = (p: Page) => p.evaluate(installRecorder, 'live' as const);

// ---- Tests ----

test('the card falls in from above right after the deal countdown and lands at rest', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const asha = phones.Asha;
  await recordLive(asha);

  const dealtAt = Date.now();
  await start(host);
  await expect(dealDialog(asha)).toBeVisible();
  // Under the countdown: the wrapper is there, without the arrival yet.
  await expect(wrapper(asha)).not.toHaveClass(/card-arrive/);
  await expect(dealDialog(asha)).toHaveCount(0, { timeout: 8000 });
  await expect(wrapper(asha)).toHaveClass(/(^|\s)card-arrive(\s|$)/);
  await expect(wrapper(asha)).toHaveAttribute('data-arrive', 'full');

  const rec = await recording(asha);
  const f = rec.frames;
  expect(f.length, 'frames recorded').toBeGreaterThan(10);
  // It starts as the countdown closes (same render, give or take a frame).
  expect(rec.dialogGoneAt, 'the countdown closed').not.toBeNull();
  expect(Math.abs((rec.start as number) - (rec.dialogGoneAt as number)), 'arrival starts with the countdown closing').toBeLessThan(100);

  // Right as it starts: well above the screen, tilted, with the arrival and shadow animations running.
  const first = f[0];
  const viewportH = 844;
  expect(first.t).toBeLessThan(50);
  expect(first.ty, `first ty ${first.ty}`).toBeLessThan(-0.9 * viewportH);
  expect(first.deg, `first angle ${first.deg}`).toBeLessThan(-10);
  expect(first.top + first.height, 'the card starts off screen, above the top').toBeLessThan(0);
  const names = first.anims.map((a) => `${a.name}${a.pseudo ?? ''}:${a.state}`);
  expect(names).toContain('card-arrive:running');
  expect(names).toContain('card-arrive-shadow::after:running');

  // ~250 ms: most of the way down, still moving toward rest.
  const mid = at(f, 250);
  expect(mid.ty, `ty at ${mid.t.toFixed(0)} ms: ${mid.ty}`).toBeGreaterThan(first.ty / 2);
  expect(mid.ty).toBeLessThan(10);
  // It only ever moves down until the overshoot (no bouncing back up on the way in).
  const falling = f.filter((x) => x.t < 0.75 * ARRIVE_MS);
  for (let i = 1; i < falling.length; i++) expect(falling[i].ty, `frame ${i} at ${falling[i].t.toFixed(0)} ms`).toBeGreaterThanOrEqual(falling[i - 1].ty - 0.5);
  // A small overshoot past rest (keyframe 80%: translateY(6px) rotate(1.5deg)), never more.
  const maxTy = Math.max(...f.map((x) => x.ty));
  expect(maxTy, 'overshoot below rest').toBeGreaterThan(0.5);
  expect(maxTy, 'overshoot stays small').toBeLessThanOrEqual(6.5);
  expect(Math.max(...f.map((x) => x.deg)), 'rotation overshoot stays small').toBeLessThanOrEqual(1.6);

  // ~700 ms and after: at rest, every arrival animation done.
  const late = f.filter((x) => x.t >= ARRIVE_MS + 100);
  expect(late.length).toBeGreaterThan(0);
  for (const x of late) {
    expect(isRest(x), `at rest at ${x.t.toFixed(0)} ms: ${JSON.stringify(x)}`).toBe(true);
    expect(x.opacity).toBe(1);
    expect(x.anims.filter((a) => a.state === 'running'), `running at ${x.t.toFixed(0)} ms`).toEqual([]);
  }
  const landed = late[late.length - 1];

  // Same box as the card on a freshly loaded page.
  const reloaded = await reloadAndRecord(asha, dealtAt);
  const rest = reloaded.frames[reloaded.frames.length - 1];
  for (const k of ['top', 'left', 'width', 'height'] as const) expect(Math.abs(landed[k] - rest[k]), `${k}: ${landed[k]} vs ${rest[k]}`).toBeLessThan(1);
});

test('the card can be flipped during the arrival and right after it', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const ben = phones.Ben;
  // Freeze the arrival mid-flight the moment it starts, so the tap lands on a moving card deterministically.
  await ben.evaluate(() => {
    new MutationObserver((_, obs) => {
      const el = document.querySelector('.card-arrive');
      if (!el) return;
      obs.disconnect();
      for (const a of el.getAnimations({ subtree: true })) {
        a.pause();
        a.currentTime = 300;
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });

  await start(host);
  await expect(dealDialog(ben)).toHaveCount(0, { timeout: 8000 });
  await expect(wrapper(ben)).toHaveClass(/card-arrive/);
  // Still mid-animation: paused part-way, off its rest position.
  const during = await ben.evaluate(() => {
    const el = document.querySelector('.card-arrive') as HTMLElement;
    return { transform: getComputedStyle(el).transform, states: el.getAnimations().map((a) => a.playState) };
  });
  expect(during.states).toEqual(['paused']);
  expect(during.transform).not.toBe('none');
  expect(during.transform).not.toBe('matrix(1, 0, 0, 1, 0, 0)');
  await expect(cardBtn(ben)).toHaveAttribute('aria-pressed', 'false');

  // A real tap on the in-flight card flips it.
  await cardBtn(ben).click();
  await expect(cardBtn(ben)).toHaveAttribute('aria-pressed', 'true');
  await expect(ben.locator('.rcard')).toHaveAttribute('data-face', 'up');

  // Let it land: the flip did not restart the arrival, it simply finishes.
  await resume(ben);
  await ben.waitForFunction(() =>
    (document.querySelector('.card-arrive') as HTMLElement).getAnimations().every((a) => a.playState === 'finished'),
  );
  const after = await ben.evaluate(() => {
    const el = document.querySelector('.card-arrive') as HTMLElement;
    return { transform: getComputedStyle(el).transform, count: el.getAnimations().length };
  });
  expect(after.count).toBe(1);
  expect(['none', 'matrix(1, 0, 0, 1, 0, 0)']).toContain(after.transform);

  // Right after landing: tap to hide, tap to show again.
  await cardBtn(ben).click();
  await expect(cardBtn(ben)).toHaveAttribute('aria-pressed', 'false');
  await expect(ben.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await cardBtn(ben).click();
  await expect(cardBtn(ben)).toHaveAttribute('aria-pressed', 'true');
});

test('a reload after the deal shows the card at rest with no arrival', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const chloe = phones['Chloé'];
  const dealtAt = Date.now();
  await start(host);
  await expect(dealDialog(chloe)).toHaveCount(0, { timeout: 8000 });
  await expect(wrapper(chloe)).toHaveClass(/card-arrive/);

  const rec = await reloadAndRecord(chloe, dealtAt);
  await expect(chloe.locator('.cardscreen')).toHaveAttribute('data-arrived-live', 'false');
  await expect(chloe.locator('.card-arrive')).toHaveCount(0);
  await expect(wrapper(chloe)).not.toHaveAttribute('data-arrive', /.*/);
  for (const x of rec.frames) {
    expect(x.cls, `card-arrive at ${x.t.toFixed(0)} ms`).toBe(false);
    expect(isRest(x), `wrapper moved at ${x.t.toFixed(0)} ms: ${JSON.stringify(x)}`).toBe(true);
    expect(x.anims.filter((a) => a.name.startsWith('card-arrive')), `arrival animation at ${x.t.toFixed(0)} ms`).toEqual([]);
  }
  // The card itself is in place from its first frame (only RoleCard's own 32 px mount rise, at most).
  const end = rec.frames[rec.frames.length - 1];
  const spread = Math.max(...rec.frames.map((x) => Math.abs(x.top - end.top)));
  expect(spread, 'the card does not travel on a reload').toBeLessThanOrEqual(32.5);
  expect(Math.max(...rec.frames.map((x) => Math.abs(x.left - end.left)))).toBeLessThan(0.5);
  await expect(cardBtn(chloe)).toHaveAttribute('aria-pressed', 'false');
});

test('reduced motion: the card only fades in, with no travel or spin', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const dev = phones.Dev;
  await dev.emulateMedia({ reducedMotion: 'reduce' });
  await recordLive(dev);

  await start(host);
  await expect(dealDialog(dev)).toHaveCount(0, { timeout: 8000 });
  await expect(wrapper(dev)).toHaveClass(/card-arrive/);
  await expect(wrapper(dev)).toHaveAttribute('data-arrive', 'reduced');

  const rec = await recording(dev);
  const f = rec.frames;
  const names = new Set(f.flatMap((x) => x.anims.map((a) => `${a.name}${a.pseudo ?? ''}`)));
  expect([...names]).toEqual(['card-arrive-fade']);
  const end = f[f.length - 1];
  for (const x of f) {
    expect(isRest(x), `transform at ${x.t.toFixed(0)} ms: ${JSON.stringify(x)}`).toBe(true);
    expect(Math.abs(x.top - end.top), `card moved at ${x.t.toFixed(0)} ms`).toBeLessThan(0.5);
    expect(Math.abs(x.left - end.left)).toBeLessThan(0.5);
  }
  // Opacity: starts faint, ends opaque, by ~200 ms.
  expect(f[0].opacity, 'starts faded').toBeLessThan(0.5);
  for (const x of f.filter((y) => y.t >= 300)) expect(x.opacity).toBe(1);
});

test('a playing host sees their own card arrive on /host', async ({ context }) => {
  const { host } = await readyLobby(context, 'Hosta');
  await recordLive(host);

  await start(host);
  await expect(dealDialog(host)).toHaveCount(0, { timeout: 8000 });
  await host.getByRole('button', { name: 'Skip, no Sheriff this game' }).click();
  await expect(host.getByRole('heading', { name: 'Your card has arrived' })).toBeVisible();
  await expect(wrapper(host)).toHaveClass(/card-arrive/);
  await expect(wrapper(host)).toHaveAttribute('data-arrive', 'full');

  const rec = await recording(host);
  const f = rec.frames;
  expect(f[0].ty, `first ty ${f[0].ty}`).toBeLessThan(-0.9 * 844);
  expect(f[0].anims.map((a) => `${a.name}:${a.state}`)).toContain('card-arrive:running');
  expect(at(f, 250).ty).toBeGreaterThan(f[0].ty / 2);
  for (const x of f.filter((y) => y.t >= ARRIVE_MS + 100)) expect(isRest(x), `at rest at ${x.t.toFixed(0)} ms`).toBe(true);
  await expect(cardBtn(host)).toHaveAttribute('aria-pressed', 'false');
});

test('the off-screen start adds no page scroll', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const farah = phones.Farah;
  await recordLive(farah);
  const dealtAt = Date.now();
  await start(host);
  await expect(dealDialog(farah)).toHaveCount(0, { timeout: 8000 });
  const live = await recording(farah);
  expect(live.frames.length).toBeGreaterThan(10);

  const reloaded = await reloadAndRecord(farah, dealtAt);
  const rest = reloaded.frames[reloaded.frames.length - 1];
  for (const x of live.frames) {
    const when = `at ${x.t.toFixed(0)} ms`;
    expect(x.scrollH, `scrollHeight ${when}`).toBeLessThanOrEqual(rest.scrollH);
    expect(x.scrollW, `scrollWidth ${when}`).toBeLessThanOrEqual(rest.scrollW);
    expect(x.scrollW, `horizontal overflow ${when}`).toBeLessThanOrEqual(x.clientW);
    expect(x.scrollX, `scrollX ${when}`).toBe(0);
    expect(x.scrollY, `scrollY ${when}`).toBe(0);
  }
  // And once landed, the page is exactly the reloaded page's size.
  const landed = live.frames[live.frames.length - 1];
  expect(landed.scrollH).toBe(rest.scrollH);
  expect(landed.scrollW).toBe(rest.scrollW);
});

test('evidence: the card mid-flight and landed', async ({ context }) => {
  const { host, phones } = await readyLobby(context);
  const asha = phones.Asha;
  // Freeze the arrival the moment it starts.
  await asha.evaluate(() => {
    new MutationObserver((_, obs) => {
      const el = document.querySelector('.card-arrive');
      if (!el) return;
      obs.disconnect();
      for (const a of el.getAnimations({ subtree: true })) a.pause();
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await start(host);
  await expect(dealDialog(asha)).toHaveCount(0, { timeout: 8000 });
  await expect(wrapper(asha)).toHaveAttribute('data-arrive', 'full');

  const paused = await pauseAt(asha, 300);
  expect(paused).toEqual(expect.arrayContaining(['card-arrive', 'card-arrive-shadow']));
  await asha.screenshot({ path: `${EVIDENCE}/card-midflight.png` });
  // An earlier frame too, where the fall itself is visible.
  await pauseAt(asha, 120);
  await asha.screenshot({ path: `${EVIDENCE}/card-midflight-120ms.png` });

  await resume(asha);
  await asha.waitForFunction(() =>
    (document.querySelector('.card-arrive') as HTMLElement).getAnimations({ subtree: true }).every((a) => a.playState === 'finished'),
  );
  await asha.screenshot({ path: `${EVIDENCE}/card-landed.png` });
});
