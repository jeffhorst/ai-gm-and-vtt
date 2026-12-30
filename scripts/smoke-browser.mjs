// Optional end-to-end drill. Requires built workspaces, a local Playwright
// installation and Chrome. Never starts the normal campaign entry point.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { buildServer } from '../apps/server/dist/app.js';

const root = resolve(import.meta.dirname, '..');
const webRoot = resolve(root, 'apps/web');
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const vite = await import(
  new URL('../apps/web/node_modules/vite/dist/node/index.js', import.meta.url)
);
const host = '127.0.0.1';
const probe = createServer();
await new Promise((done, fail) => probe.once('error', fail).listen(0, host, done));
const port = probe.address().port;
await new Promise((done) => probe.close(done));
const origin = `http://${host}:${port}`;
const password = randomUUID();
const srv = await buildServer({
  campaignDbPath: ':memory:',
  pf1eDbPath: resolve(root, 'fixtures/pf1e-test.sqlite'),
  allowSoloFallback: false,
  gmPassword: password,
  webOrigin: origin,
});
let web;
let browser;
try {
  const address = await srv.app.listen({ host, port: 0 });
  process.env.PORT = new URL(address).port;
  process.env.WEB_PORT = String(port);
  process.env.WEB_HOST = host;
  process.env.VTT_MODE = 'shared';
  web = await vite.createServer({
    root: webRoot,
    server: { host, port, strictPort: true },
    logLevel: 'error',
  });
  await web.listen();
  const errors = [];
  // Real browser zoom on an isolated Chromium profile. Confirm the effective
  // dimensions so an ignored preference cannot silently pass this test.
  const profile = mkdtempSync(resolve(tmpdir(), 'vtt-zoom-'));
  let zoomContext;
  try {
    mkdirSync(resolve(profile, 'Default'));
    writeFileSync(
      resolve(profile, 'Default/Preferences'),
      JSON.stringify({ partition: { default_zoom_level: { x: Math.log(2) / Math.log(1.2) } } }),
    );
    zoomContext = await chromium.launchPersistentContext(profile, {
      channel: process.env.BROWSER_CHANNEL || 'chrome',
      headless: true,
      args: ['--enable-unsafe-swiftshader'],
      viewport: { width: 1440, height: 900 },
    });
    const zoom = zoomContext.pages()[0];
    zoom.on('pageerror', (e) => errors.push(e.message));
    await zoom.goto(origin);
    assert.deepEqual(
      await zoom.evaluate(() => [window.innerWidth, window.innerHeight]),
      [720, 450],
    );
    await zoom.getByLabel('Username').fill('gm');
    await zoom.getByLabel('Password').fill(password);
    await zoom.getByLabel('Password').press('Enter');
    await zoom.locator('[data-board-draws] canvas').waitFor();
    assert((await zoom.getByTestId('pixi-battlemap-host').boundingBox()).height >= 140);
    for (const name of ['Party', 'Table', 'Board']) {
      const tab = zoom.getByRole('button', { name, exact: true });
      await tab.focus();
      await zoom.keyboard.press('Enter');
      await tab.and(zoom.locator('[aria-pressed="true"]')).waitFor();
    }
    const tree = await zoom.locator('body').ariaSnapshot();
    assert.match(tree, /main "Game board"/);
    assert.match(tree, /navigation "Workspace"/);
    assert.match(tree, /button "Select /);
    console.log('Passed 200% browser zoom and accessible board controls.');
  } finally {
    await zoomContext?.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
  }
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || 'chrome',
    headless: true,
    args: ['--enable-unsafe-swiftshader'],
  });
  async function login(username, width) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin);
    await page.getByLabel('Username').fill(username);
    await page.getByLabel('Password').fill(password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByText('● Live', { exact: true }).waitFor();
    await page.locator('[data-board-draws] canvas').waitFor();
    return page;
  }
  const gm = await login('gm', 1500);
  // Exercise the lazy PDF chunk using a one-page, locally generated document.
  const sheet = await browser.newPage();
  await sheet.setContent('<p>Campaign fixture</p>');
  const pdf = await sheet.pdf();
  await sheet.close();
  const pdfChecks = await gm.evaluate(
    async (bytes) => {
      const { readPdf } = await import('/src/lib/module-pdf.ts');
      const file = new File([new Uint8Array(bytes)], 'fixture.pdf');
      const rows = await readPdf(file, () => {}, 1);
      const controller = new AbortController();
      const pending = readPdf(file, () => {}, undefined, controller.signal);
      controller.abort();
      const cancelled = await pending.then(
        () => false,
        (e) => e.name === 'AbortError',
      );
      return { rendered: !!rows[0]?.map, cancelled };
    },
    [...pdf],
  );
  assert.deepEqual(pdfChecks, { rendered: true, cancelled: true });
  const api = async (path, data) => {
    const res = await gm.request.post(`${origin}/api/${path}`, { data });
    assert.ok(res.ok(), `${path} returned ${res.status()}`);
    return res.json();
  };
  const { user } = await api('auth/register', {
    username: 'player',
    displayName: 'Player',
    password,
  });
  const base = 'campaigns/camp-roadside-ambush';
  await api(`${base}/members`, {
    userId: user.id,
    role: 'player',
    actorIds: ['actor-dexter-nightshade'],
  });

  // All fixtures are ephemeral. Check native modal focus, draft protection and Escape.
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  async function openWithKeys(name, title) {
    const trigger = button(gm, name);
    await trigger.focus();
    await gm.keyboard.press('Enter');
    const dialog = gm.getByRole('dialog', { name: title });
    await dialog.waitFor();
    assert(
      await dialog.evaluate((el) => el.matches(':modal') && el.contains(document.activeElement)),
    );
    return dialog;
  }
  for (const [name, title] of [
    ['Import .por', /Hero Lab/],
    ['Upload Map', /Upload 2D/],
    ['Modules', /Module Review/],
  ]) {
    const dialog = await openWithKeys(name, title);
    await gm.keyboard.press('Shift+Tab');
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
    if (name === 'Modules') {
      await dialog
        .locator('input[type=file]')
        .first()
        .setInputFiles({
          name: 'synthetic.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('A1. The courtyard\nA small stone archway.'),
        });
      await dialog.getByText('Approve entry').waitFor();
      gm.once('dialog', (prompt) => prompt.dismiss());
      await gm.keyboard.press('Escape');
      assert(await dialog.isVisible());
      gm.once('dialog', (prompt) => prompt.accept());
    }
    await gm.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert(await button(gm, name).evaluate((el) => document.activeElement === el));
  }
  for (const [width, height] of [
    [1024, 768],
    [720, 450],
    [390, 760],
  ]) {
    await gm.setViewportSize({ width, height });
    const host = gm.getByTestId('pixi-battlemap-host');
    assert((await host.boundingBox()).width >= Math.min(width - 10, 480));
    assert((await host.boundingBox()).height >= 140);
    for (const [tab, panel] of [
      ['Party', 'Party tools'],
      ['Table', 'Table tools'],
      ['Board', 'Game board'],
    ]) {
      await button(gm, tab).focus();
      await gm.keyboard.press('Enter');
      assert(
        await gm.getByRole(tab === 'Board' ? 'main' : 'complementary', { name: panel }).isVisible(),
      );
    }
  }
  await gm.setViewportSize({ width: 1500, height: 900 });
  await gm.getByRole('button', { name: /Digital Dice/ }).press('Enter');
  await gm.getByRole('button', { name: /^Skills \(/ }).press('Enter');
  const skill = gm.getByRole('button', { name: /^Roll Perception / });
  await skill.press('Enter');
  const physical = gm.getByRole('dialog', { name: 'Physical Die-Face Entry' });
  await physical.waitFor();
  await gm.keyboard.press('Escape');
  await physical.waitFor({ state: 'hidden' });
  assert(await skill.evaluate((el) => el === document.activeElement));
  await gm.getByRole('button', { name: /Physical Dice/ }).press('Enter');
  // Keep only one software-rendered board active until the two-viewer checks.
  const player = await login('player', 1220);
  assert.ok(await player.getByRole('button', { name: 'GM View' }).isDisabled());
  const board = gm.locator('[data-board-draws]').first();
  await board.waitFor();
  const draws = () => board.evaluate((el) => Number(el.dataset.boardDraws));
  const beforeChat = await draws();
  const chat = player.getByPlaceholder('Speak or type');
  await chat.fill('Browser check one');
  await chat.press('Enter');
  await gm.getByText('Browser check one', { exact: true }).first().waitFor();
  const afterChat = await draws();
  assert.equal(afterChat, beforeChat, 'Chat-only state should not rebuild Pixi layers');
  const token = Object.values(srv.aiService.getCampaignState('camp-roadside-ambush').tokens)[0];
  await api(`${base}/commands`, {
    type: 'token.move',
    opId: 'smoke-move',
    payload: { tokenId: token.id, x: token.x + 70, y: token.y },
  });
  await gm.waitForFunction(
    (n) => Number(document.querySelector('[data-board-draws]')?.dataset.boardDraws) > n,
    afterChat,
  );
  console.log('Last board construction ms', await board.getAttribute('data-board-draw-ms'));
  const controlled = Object.values(
    srv.aiService.getCampaignState('camp-roadside-ambush').tokens,
  ).find((t) => t.actorId === 'actor-dexter-nightshade');
  const selectToken = player
    .getByRole('main')
    .getByRole('button', { name: `Select ${controlled.label}`, exact: true });
  await selectToken.focus();
  await player.keyboard.press('Enter');
  // Reach the move command through the real tab order.
  for (
    let n = 0;
    n < 20 && !(await button(player, 'Move token').evaluate((el) => el === document.activeElement));
    n++
  )
    await player.keyboard.press('Tab');
  assert(await button(player, 'Move token').evaluate((el) => el === document.activeElement));
  await player.keyboard.press('Enter');
  const move = player.getByRole('dialog', { name: /Move token/ });
  await move.getByLabel('Column').fill('4');
  await move.getByLabel('Row').fill('3');
  await player.keyboard.press('Enter');
  await move.waitFor({ state: 'hidden' });
  const moved = srv.aiService.getCampaignState('camp-roadside-ambush');
  const grid = moved.scenes[controlled.sceneId].grid;
  assert.equal(moved.tokens[controlled.id].x, grid.offsetX + 4.5 * grid.cellSizePx);
  assert.equal(moved.tokens[controlled.id].y, grid.offsetY + 3.5 * grid.cellSizePx);
  const reconnected = player.waitForEvent('websocket', {
    predicate: (socket) => socket.url().includes('/ws/campaigns/'),
  });
  for (const socket of srv.app.websocketServer.clients) socket.close(1012, 'Smoke test reconnect');
  await api(`${base}/commands`, {
    type: 'message.post',
    opId: 'browser2',
    payload: {
      messageId: 'second',
      channelId: 'chan-public',
      senderName: 'GM',
      body: 'Browser check two',
    },
  });
  const socket = await reconnected;
  await player.getByText('Browser check two', { exact: true }).first().waitFor();
  const frame = socket.waitForEvent('framereceived', {
    predicate: ({ payload }) => String(payload).includes('test-npc'),
  });
  await api(`${base}/commands`, {
    type: 'npc.upsert',
    opId: 'test-npc',
    payload: {
      npc: {
        id: 'test-npc',
        campaignId: 'camp-roadside-ambush',
        name: 'Scholar',
        gmSecrets: 'hidden-marker',
        history: [
          {
            id: 'h',
            text: 'private-marker',
            visibility: 'actor:another',
            occurredAt: new Date().toISOString(),
          },
        ],
      },
    },
  });
  assert.doesNotMatch(String((await frame).payload), /hidden-marker|private-marker/);
  await player.getByRole('button', { name: 'Sign out' }).click();
  await player.getByLabel('Username').waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'Passed sign-in, responsive docks, dialogs, keyboard movement, chat, reconnect, privacy and sign-out.',
  );
} finally {
  await browser?.close();
  await web?.close();
  await srv.close();
}
