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
    await button(gm, 'GM Tools').click();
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
    ['Import Hero Lab (.por)', /Hero Lab/],
    ['Upload Battlemap', /Upload 2D/],
    ['Modules & Forge', /Module Review/],
  ]) {
    const dialog = await openWithKeys(name, title);
    await gm.keyboard.press('Shift+Tab');
    assert(await dialog.evaluate((el) => el.contains(document.activeElement)));
    if (name === 'Modules & Forge') {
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
    assert(await button(gm, 'GM Tools').evaluate((el) => document.activeElement === el));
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
  const characterHeader = gm.getByRole('button', { name: /^Dexter Nightshade.*Level / });
  assert.equal(await characterHeader.getAttribute('aria-expanded'), 'false');
  await characterHeader.click();
  const details = gm.getByLabel('Character details');
  assert.match(await details.innerText(), /Hair color\s+Black/);
  await button(gm, 'Edit story').click();
  const storyDialog = gm.getByRole('dialog', { name: 'Background Story' });
  await storyDialog.getByRole('textbox').fill('A test background.');
  await button(gm, 'Save story').click();
  await storyDialog.waitFor({ state: 'hidden' });
  await gm.getByText('A test background.', { exact: true }).waitFor();
  await characterHeader.press('Enter');
  await details.waitFor({ state: 'detached' });
  await characterHeader.click();
  await gm.getByText('A test background.', { exact: true }).waitFor();
  await characterHeader.click();
  const hp = gm.getByRole('region', { name: 'Hit Points', exact: true });
  const current = hp.getByRole('textbox', { name: 'Current HP' });
  const temp = hp.getByRole('textbox', { name: 'Temp HP' });
  const maxHp = hp.getByTitle('Show or hide maximum HP breakdown');
  const hpMath = hp.getByRole('region', { name: 'Max HP breakdown' });
  assert.doesNotMatch(await hp.innerText(), /HP roll/);
  await maxHp.click();
  assert.match(await hpMath.innerText(), /Level 1 HP roll\s+6/);
  assert.match(await hpMath.innerText(), /Constitution/);
  assert.match(await hpMath.innerText(), /Favored class bonus\s+\+0/);
  await maxHp.click();
  assert.equal(await hpMath.count(), 0);
  const hpValue = async (input, value) => {
    await gm.waitForFunction(
      ([el, n]) => el.value === n,
      [await input.elementHandle(), String(value)],
      { timeout: 4000 },
    );
  };
  await current.fill('-1');
  await current.press('Enter');
  await button(gm, 'Increase HP').click();
  await hpValue(current, 0);
  await temp.fill('1');
  await temp.press('Tab');
  await button(gm, 'Decrease HP').click();
  await hpValue(temp, 0);
  assert.equal(await current.inputValue(), '0');
  await current.fill('7');
  await current.press('Enter');
  await hp.getByRole('alert').waitFor();
  await current.fill('6');
  await current.press('Enter');
  await gm.getByRole('button', { name: 'Increase HP', disabled: true }).waitFor();
  const ac = gm.getByRole('region', { name: 'AC', exact: true });
  assert.deepEqual(
    await gm.getByRole('heading', { name: /^(Ability Scores|AC|Saves)$/ }).allTextContents(),
    ['Ability Scores', 'AC', 'Saves'],
  );
  assert(await ac.getByRole('heading', { name: 'AC' }).isVisible());
  assert.equal(await ac.getByRole('button', { name: /^\(/ }).count(), 3);
  const saves = gm.getByRole('region', { name: 'Saves', exact: true });
  assert(await saves.getByRole('heading', { name: 'Saves' }).isVisible());
  assert.equal(await saves.getByRole('button', { name: /^(Fortitude|Reflex|Will)/ }).count(), 3);
  const reflex = saves.getByRole('button', { name: /^Reflex/ });
  await reflex.click();
  assert(await saves.getByRole('region', { name: 'Reflex breakdown' }).isVisible());
  assert.match(await saves.innerText(), /\(class\)/);
  const scores = gm.getByRole('region', { name: 'Ability Scores', exact: true });
  assert(await scores.getByRole('heading', { name: 'Ability Scores' }).isVisible());
  assert.equal(await scores.getByText(/^(str|dex|con|int|wis|cha)$/i).count(), 6);
  for (const name of [
    'Strength',
    'Dexterity',
    'Constitution',
    'Intelligence',
    'Wisdom',
    'Charisma',
  ]) {
    const stat = scores.getByRole('button', { name: new RegExp(`^${name} `) });
    await stat.click();
    const math = scores.getByRole('region', { name: `${name} breakdown` });
    assert.doesNotMatch(await math.innerText(), /round down|÷/);
    if (name === 'Intelligence') assert.match(await math.innerText(), /Human \(racial\)\s+\+2/);
    assert.equal(await saves.getByRole('region').count(), 0);
    await stat.click();
    assert.equal(await math.count(), 0);
  }
  const normalAc = ac.getByRole('button', { name: /^\(Normal\)/ });
  const formula = gm.getByRole('region', { name: 'AC (Normal) breakdown' });
  await normalAc.click();
  assert.doesNotMatch(await formula.innerText(), /Shield|Mage Armor/);
  assert.doesNotMatch(await normalAc.getAttribute('title'), /suppressed/);
  await normalAc.click();
  const party = gm.getByRole('complementary', { name: 'Party tools' });
  const spellsTab = party.getByRole('button', { name: /^Spells$/ });
  const minionsTab = party.getByRole('button', { name: /^Minions$/ });
  assert(await spellsTab.isVisible());
  await minionsTab.click();
  await party.getByRole('button', { name: 'Open Sheet' }).click();
  assert.equal(await spellsTab.count(), 0);
  assert.equal(await minionsTab.count(), 0);
  assert(await normalAc.isVisible());
  await party.getByRole('button', { name: /^Dexter Nightshade(?!.*Level)/ }).click();
  await button(gm, 'Core').click();
  const combat = party.getByRole('region', { name: 'Combat', exact: true });
  await combat.getByTitle(/^Roll Dagger/).waitFor();
  await button(gm, 'Features').click();
  for (const section of ['Racial', 'Class', 'Feats', 'Traits', 'Special Abilities']) {
    await button(gm, `Add to ${section}`).waitFor();
  }
  await button(gm, 'Edit Scribe Scroll').click();
  await gm.getByRole('dialog', { name: 'Edit feature' }).waitFor();
  await gm.keyboard.press('Escape');
  await button(gm, 'Gear').click();
  const quantity = party.getByLabel('Quantity of Trail rations', { exact: true });
  await button(gm, 'Increase Trail rations').click();
  await quantity.filter({ hasText: /^31$/ }).waitFor();
  await button(gm, 'Decrease Trail rations').click();
  await quantity.filter({ hasText: /^30$/ }).waitFor();
  await button(gm, 'Manage Trail rations').click();
  await button(gm, 'Remove Trail rations').click();
  const removeDialog = gm.getByRole('dialog', { name: 'Remove gear' });
  await removeDialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await quantity.innerText(), '30');
  await button(gm, 'Manage Trail rations').click();
  await button(gm, 'Remove Trail rations').click();
  await removeDialog.getByRole('button', { name: 'Remove' }).click();
  await quantity.waitFor({ state: 'detached' });
  await party.getByRole('button', { name: /^Sheet/ }).click();
  await gm.getByRole('button', { name: /Digital$/ }).press('Enter');
  await button(gm, 'Skills').press('Enter');
  assert.equal(await party.getByPlaceholder(/Filter skills/).count(), 0);
  const skill = gm.getByRole('button', { name: /^Roll Perception / });
  const inspect = gm.getByRole('button', { name: /^Perception .* breakdown$/ });
  assert.match(await skill.innerText(), /^[+-]\d+$/);
  assert((await party.locator('button[aria-label*="armor check penalty"] svg').count()) > 0);
  const visibility = party.getByText('Show / Hide Skills', { exact: true });
  await visibility.click();
  assert.equal(await party.getByRole('checkbox', { name: /^Knowledge \(/ }).count(), 10);
  await party.getByText(/^Perform specialties/).click();
  const dance = party.getByRole('checkbox', { name: 'Perform (dance)', exact: true });
  assert.equal(await dance.isChecked(), false);
  await dance.check();
  const danceRoll = party.getByRole('button', { name: /^Roll Perform \(dance\)/ });
  assert(await danceRoll.isVisible());
  const showPerception = party.getByRole('checkbox', { name: 'Perception', exact: true });
  await showPerception.uncheck();
  assert.equal(await skill.count(), 0);
  await button(gm, 'Core').click();
  await button(gm, 'Skills').click();
  assert.equal(await skill.count(), 0);
  assert(await danceRoll.isVisible());
  assert(await showPerception.isVisible());
  await showPerception.check();
  await visibility.click();
  await inspect.click();
  const explanation = gm.getByRole('region', { name: 'Perception breakdown' });
  assert.match(await explanation.innerText(), /WIS modifier/);
  assert.match(await explanation.innerText(), /Ranks/);
  assert.equal(await gm.getByRole('dialog').count(), 0);
  await inspect.click();
  assert.equal(await explanation.count(), 0);
  await skill.press('Enter');
  const physical = gm.getByRole('dialog', { name: 'Physical Die-Face Entry' });
  await physical.waitFor();
  await gm.keyboard.press('Escape');
  await physical.waitFor({ state: 'hidden' });
  assert(await skill.evaluate((el) => el === document.activeElement));
  await skill.press('Enter');
  const face = physical.getByRole('textbox');
  await face.fill('3');
  await face.press('Enter');
  await physical.waitFor({ state: 'hidden' });
  const receipt = gm.getByRole('status').filter({ hasText: /Roll saved .*Perception.* · 3 / });
  await receipt.waitFor();
  await gm.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await receipt.waitFor({ state: 'hidden' });
  await gm.getByRole('button', { name: /Physical$/ }).press('Enter');
  // Keep only one software-rendered board active until the two-viewer checks.
  const player = await login('player', 1220);
  assert.ok(await player.getByRole('button', { name: 'GM', exact: true }).isDisabled());
  const board = gm.locator('[data-board-draws]').first();
  await board.waitFor();
  const draws = () => board.evaluate((el) => Number(el.dataset.boardDraws));
  const beforeChat = await draws();
  // The roll was made before this player connected. Its Table Chat entry must survive a fresh connection.
  const rollPost = player
    .locator('p')
    .filter({ hasText: /Physical roll .*Perception.*faces \[3\]/ });
  await rollPost.first().waitFor();
  assert.equal(await rollPost.count(), 1);
  const chat = player.getByPlaceholder('Speak or type');
  await player.getByText('Gear commands', { exact: true }).click();
  await player.getByRole('button', { name: '/coin Party +12sp', exact: true }).click();
  await chat.press('Enter');
  await gm
    .getByText(/Party · \+12sp/)
    .first()
    .waitFor();
  await player.getByText('Gear commands', { exact: true }).click();
  await chat.fill('/buy Party "Test lantern" 2sp 2 lb=1');
  await chat.press('Enter');
  await gm
    .getByText(/Bought 2 × Test lantern for 4sp/)
    .first()
    .waitFor();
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
