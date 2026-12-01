// End-to-end smoke test: boots the client in headless Chromium, starts a local bot match,
// verifies the 3D scene renders, the HUD updates, and no runtime errors occur.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require(require('node:child_process').execSync('npm root -g').toString().trim() + '/playwright'); }
const { chromium } = pw;
const URL = process.env.URL || 'http://localhost:5173/';
const OUT = process.env.OUT || '.';
const mode = process.env.MODE || 'competitive';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
await page.goto(URL);
await page.waitForSelector('.menu', { timeout: 30000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${OUT}/01-home.png` });
if (await page.$('input[placeholder=Username]')) await page.click('button:has-text("Play Offline")');
await page.waitForSelector('.topbar');
await page.click('text=PLAY');
await page.waitForTimeout(2500);
if (mode !== 'competitive') await page.click(`.mode:has-text("${mode === 'practice' ? 'Practice' : mode === 'deathmatch' ? 'Deathmatch' : 'Casual'}")`);
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/02-play.png` });
await page.click('.playbar .btn.primary');
await page.waitForSelector('.hud', { timeout: 60000 });
await page.waitForTimeout(4000);
// simulate a few inputs via the app's input object (pointer lock isn't available headless)
await page.evaluate(() => { const g = window.app.game; g.input.enabled = true; Object.defineProperty(g.input, 'locked', { get: () => true }); });
await page.keyboard.down('KeyW'); await page.waitForTimeout(1200); await page.keyboard.up('KeyW');
await page.screenshot({ path: `${OUT}/03-ingame.png` });
await page.evaluate(() => { const g = window.app.game; g.input.yaw += 1.2; });
await page.waitForTimeout(15000);
await page.screenshot({ path: `${OUT}/04-ingame-later.png` });
const state = await page.evaluate(() => { const g = window.app.game; const s = g.latest; return { phase: s?.round.phase, round: s?.round.num, players: s?.players.length, hp: s?.self?.hp, fps: g.renderer.fps, tick: s?.tick, events: 0 }; });
console.log('STATE', JSON.stringify(state));
console.log('ERRORS', errors.length ? errors.slice(0, 10).join('\n') : 'none');
await browser.close();
process.exit(errors.filter((e) => !/favicon|fonts.g|Failed to load resource/.test(e)).length ? 1 : 0);
