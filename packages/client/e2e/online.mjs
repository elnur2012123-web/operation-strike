// Online E2E: two players register, become friends, party up, start a party bot match on the
// dedicated server, then exercise inventory (case opening + 3D inspect), profile and leaderboards.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(require('node:child_process').execSync('npm root -g').toString().trim() + '/playwright'); }
const URL = process.env.URL || 'http://localhost:5173/?nobg'; const OUT = process.env.OUT || '.';
const browser = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const errors = [];
async function player(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } }); const page = await ctx.newPage(); page.setDefaultTimeout(60000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`)); page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`${name}: ${m.text()}`); });
  await page.goto(URL); await page.waitForSelector('input[placeholder=Username]', { timeout: 30000 });
  await page.click('text=Create an account');
  await page.fill('input[placeholder=Username]', name); await page.fill('input[placeholder=Password]', 'e2e-password-123'); await page.fill('input[placeholder="Confirm password"]', 'e2e-password-123');
  await page.click('button:has-text("Create Account")'); await page.waitForSelector('.topbar', { timeout: 60000 });
  return page;
}
const tag = Math.random().toString(36).slice(2, 7);
const a = await player('alpha_' + tag); const b = await player('bravo_' + tag);
await a.screenshot({ path: `${OUT}/on-01-home.png` });
// friends
await a.click('.nav:has-text("FRIENDS")'); await a.fill('input[placeholder="Add friend by username"]', 'bravo_' + tag); await a.click('button:has-text("Add")');
await b.waitForTimeout(800); await b.click('.nav:has-text("FRIENDS")'); await b.click('button:has-text("Accept")');
await a.waitForTimeout(800); await a.click('.nav:has-text("FRIENDS")');
await a.click('button:has-text("Create Party")'); await a.waitForTimeout(500);
await a.click('.friend-row button:has-text("Invite")'); 
await b.click('.toast button:has-text("Join")');
await a.waitForSelector('.dp-m:nth-child(3)');
await b.locator('#dp-in').fill('ready when you are'); await b.locator('#dp-in').press('Enter');
await a.waitForSelector('.dp-chat:has-text("ready when you are")', { timeout: 5000 });
await a.screenshot({ path: `${OUT}/on-02-party.png` });
// party match vs bots on the dedicated server
await a.click('.dp-actions button:has-text("Play vs Bots")');
await Promise.all([a.waitForSelector('.hud', { timeout: 30000 }), b.waitForSelector('.hud', { timeout: 30000 })]);
await a.waitForTimeout(6000);
const sa = await a.evaluate(() => { const g = window.app.game; return { kind: g.transport.kind, players: g.latest?.players.length, roster: [...g.roster.values()].filter((r) => !r.bot).map((r) => r.name), phase: g.latest?.round.phase }; });
console.log('A in game:', JSON.stringify(sa));
await a.screenshot({ path: `${OUT}/on-03-ingame.png` });
await a.evaluate(() => window.app.game.exit()); await b.evaluate(() => window.app.game.exit());
await a.waitForTimeout(1000);
// inventory: open the starter case and inspect the result
await a.click('.nav:has-text("CASES")'); await a.waitForTimeout(800);
await a.screenshot({ path: `${OUT}/on-04-cases.png` });
await a.click('.item-card:has-text("Genesis")'); await a.waitForSelector('.reel-result h2', { timeout: 180000 }); await a.waitForTimeout(1500);
const won = await a.textContent('.reel-result h2'); console.log('Case dropped:', won);
await a.screenshot({ path: `${OUT}/on-05-case-open.png` });
await a.click('.reel-result button:has-text("Continue")');
await a.click('.nav:has-text("INVENTORY")'); await a.waitForTimeout(800);
await a.screenshot({ path: `${OUT}/on-06-inventory.png` });
const first = a.locator('.item-card').first(); await first.click(); await a.waitForTimeout(1500);
await a.screenshot({ path: `${OUT}/on-07-inspect.png` });
await a.keyboard.press('Escape'); await a.click('.inspect-modal', { position: { x: 5, y: 5 } });
await a.click('.nav:has-text("PROFILE")'); await a.waitForTimeout(1200); await a.screenshot({ path: `${OUT}/on-08-profile.png` });
await a.click('.nav:has-text("LEADERBOARDS")'); await a.waitForTimeout(800); await a.screenshot({ path: `${OUT}/on-09-leaderboards.png` });
console.log('ERRORS', errors.length ? errors.join('\n') : 'none');
await browser.close();
process.exit(errors.length ? 1 : 0);
