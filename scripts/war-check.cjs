// Plays the shared war in a real browser: a realm on the device, a host, a march, a battle with orders, a raid at home,
// and saving.
// Needs `npm start` in another terminal and Chrome on the machine.
//   node scripts/war-check.cjs [address] [folder for screenshots]
// WITH=webkit or WITH=firefox,webkit plays it in other browsers (chrome when absent).
const { chromium, firefox, webkit, devices } = require('playwright');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

const address = process.argv[2] || 'http://localhost:8080/';
const OUT = process.argv[3] || join(tmpdir(), 'moldwarp-war');
mkdirSync(OUT, { recursive: true });
let bad = 0, shots = 0;
const names = (process.env.WITH || 'chrome').split(','), open_ = [];
async function screen(k, phone) { // a phone in the k-th browser
  const n = names[k % names.length], b = await { chrome: chromium, firefox, webkit }[n].launch(n === 'chrome' ? { channel: 'chrome' } : {}), d = { ...devices[n === 'webkit' ? 'iPhone 13' : phone] };
  if (n === 'firefox') delete d.isMobile; // Firefox cannot pretend to be a phone, but it knows touch
  open_.push(b);
  return b.newContext({ ...d, serviceWorkers: 'block' });
}
const ok = (good, what) => { if (!good) bad++; console.log(`${good ? 'ok  ' : 'FAIL'} ${what}`); };

function hand(p, who) { // what a finger can do. The notice about a ResizeObserver loop only says that a size changed twice in one frame
  p.on('pageerror', e => /ResizeObserver loop/.test(e.message) || ok(false, `${who}: no error in the page: ${e.message} ${e.stack.split('\n').slice(0, 4).join(' ')}`));
  p.on('console', m => { if (m.type() === 'error' && !/404/.test(m.text())) ok(false, `${who}: nothing in the console: ${m.text()}`); });
  const wait = ms => p.waitForTimeout(ms), tap = async (s, o = {}) => { await p.locator(s).first().tap({ timeout: 8000, ...o }); await wait(120); };
  const until = async (fn, arg, what, ms = 60000) => { try { await p.waitForFunction(fn, arg, { timeout: ms, polling: 100 }); ok(true, `${who}: ${what}`); } catch { await shot(`fault-${what}`); ok(false, `${who}: ${what}`); throw new Error(what); } };
  const shot = n => p.screenshot({ path: join(OUT, `${String(++shots).padStart(2, '0')}-${who}-${n.replace(/[^\w]+/g, '-')}.png`) });
  // The place on the screen of a tile of the map under the view, on the level that shows.
  const spot = i => p.evaluate(async q => { const { V } = await import('./src/ui/state.js'), r = Math.min(3, devicePixelRatio), x = q % 96, y = Math.floor(q / 96) % 96; return [(x + .5 - V.x) * V.ts / r, (y + .5 - V.y) * V.ts / r]; }, i);
  const touch = async i => { const [x, y] = await spot(i); await p.touchscreen.tap(x, y); await wait(250); };
  const text = s => p.locator(s).first().innerText();
  return { p, wait, tap, until, shot, touch, spot, text };
}
async function found(h, name) { // choose a place, and begin
  await h.tap('[data-a=r_spot]'); await h.shot('a place is found');
  await h.tap('[data-a=r_settle]'); await h.p.fill('#pname, .body input', name).catch(() => {});
  await h.tap('[data-a=embark]');
  await h.until(() => !!document.querySelector('#sheet [data-a=begin]') && moldwarp.G, 0, 'the burrow is founded');
  await h.shot('founded'); await h.tap('#sheet [data-a=begin]');
}
async function raise(h, n) { // every squad marches
  await h.tap('[data-a=r_raise]'); await h.until(() => document.querySelector('#sheet [data-a=r_tick]'), 0, 'the squads are offered');
  const l = await h.p.locator('#sheet [data-a=r_tick]').count();
  for (let k = 0; k < Math.min(n, l); k++) await h.p.locator('#sheet [data-a=r_tick]').nth(k).tap();
  await h.p.fill('#hostn', 'The Long March'); await h.shot('raising a host');
  await h.tap('[data-a=r_go]');
  await h.until(() => moldwarp.link.all('h').some(q => q.side === moldwarp.link.side), 0, 'the host stands outside');
}
async function command(h) { // orders by touch, while the battle runs
  await h.until(() => moldwarp.G && moldwarp.G.bands.length && !document.querySelector('.warscr'), 0, 'the battle is on the screen');
  await h.wait(600); await h.shot('battle');
  await h.tap('[data-a=b_do][data-k=hold]');
  await h.until(() => moldwarp.G.bands.filter(b => b.side === moldwarp.link.side).every(b => b.order.k === 'hold'), 0, 'every band holds');
  const bands = await h.p.locator('[data-a=b_band]').count();
  if (bands > 1) await h.tap('[data-a=b_band] >> nth=1');
  await h.wait(500);
  const at = await h.p.evaluate(async () => { const G = moldwarp.G, { V } = await import('./src/ui/state.js'), u = G.units.find(q => q.side === moldwarp.link.side); let i = -1; for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2]]) { const k = u.i + dx + dy * 96; if (G.walk[k] === 1 && !G.units.some(q => Math.abs(q.i - k) < 2)) i = k; } V.troop = false; moldwarp.goto(u.i); return V.z >= 0 ? i : -1; });
  if (at >= 0) { await h.touch(at); await h.until(() => moldwarp.G.bands.some(b => b.side === moldwarp.link.side && ['move', 'kill'].includes(b.order.k)), 0, 'a band goes where the finger points'); }
  await h.shot('a band moves');
  await h.tap('[data-a=b_look]'); await h.shot('looking'); await h.tap('[data-a=b_look]');
  await h.tap('[data-a=b_band] >> nth=0'); await h.tap('[data-a=b_do][data-k=fight]');
}
const armed = (h, n) => h.p.evaluate(async k => { const { arm } = await import('./test/realm-kit.js'), L = moldwarp.link, G = arm(L.wire.core, L.side, k); L.wire.send({ k: 'sync' }); return G.squads.length; }, n);

async function alone() {
  const c = await screen(0, 'Pixel 7'), h = hand(await c.newPage(), 'alone'), { p, tap, until, shot, wait } = h;
  await p.goto(address); await tap('[data-a=online]'); await shot('door');
  await tap('[data-a=r_new]'); await until(() => document.querySelector('.warscr'), 0, 'a realm grows on the device', 120000);
  await wait(400); await shot('the map');
  await found(h, 'Testing Hill');
  await p.evaluate(async () => { (await import('./src/ui/state.js')).V.autoPause = false; });
  await until(() => moldwarp.G.tick > 260, 0, 'the clock runs');
  await tap('#top [data-a=pause]'); await wait(300);
  const t = await p.evaluate(() => moldwarp.link.to); await wait(700);
  ok(t === await p.evaluate(() => moldwarp.link.to), 'alone: the realm can be paused');
  await tap('#top [data-a=pause]');
  await armed(h, 15); await wait(800);
  ok(await p.evaluate(() => moldwarp.G.squads.length) === 3, 'alone: the page fetched the changed burrow');
  await tap('#nav [data-a=wmap]'); await wait(400); await shot('war map');
  await raise(h, 2); await shot('host outside');
  if (await p.locator('.warscr [data-a=r_all]').count()) await tap('.warscr [data-a=r_all]');
  const lord = p.locator('#below [data-a=r_sq]', { hasText: 'holds' }).first();
  await lord.tap(); await wait(400); await shot('the seat of a warlord');
  await tap('#below [data-a=r_send][data-g=storm]');
  await until(() => moldwarp.link.all('h').some(q => q.side === moldwarp.link.side && q.k === 'march'), 0, 'the host marches');
  await wait(1500); await shot('on the march');
  await p.evaluate(() => moldwarp.pace(8));
  await until(() => moldwarp.link.all('f').length, 0, 'the battle begins', 200000);
  await p.evaluate(() => moldwarp.pace(1)); await wait(500);
  await p.evaluate(() => { const f = moldwarp.link.all('f')[0]; moldwarp.warMap(); return f.at; });
  await tap('.warscr [data-a=r_all]').catch(() => {});
  await shot('news of the battle');
  await tap('#below [data-a=r_sq]:has-text("Battle")'); await tap('[data-a=r_watch]');
  await command(h);
  await wait(5000); await shot('in the thick of it');
  await p.evaluate(() => moldwarp.pace(4));
  await until(() => !document.querySelector('#sheet[hidden]') && /After the battle/.test(document.querySelector('#sheet').innerText), 0, 'the battle ends with a tale of it', 240000);
  await shot('after the battle');
  await tap('#sheet [data-a=r_map]'); await wait(400); await shot('the map after the battle');
  // a raid at home
  await p.evaluate(() => moldwarp.goTo('home')); await until(() => moldwarp.G && moldwarp.link.room && moldwarp.link.room.kind === 'burrow', 0, 'the way home');
  await p.evaluate(async () => { const W = await import('./src/realm/war.js'), C = moldwarp.link.wire.core; W.sendRaid(C, C.R.sides[moldwarp.link.side], 4, 1); moldwarp.pace(8); });
  await until(() => moldwarp.G.raid, 0, 'raiders come over the map to the burrow', 120000);
  await p.evaluate(() => moldwarp.pace(1)); await wait(600); await shot('raid at home');
  // leave, and come back
  const was = await p.evaluate(() => [moldwarp.G.name, moldwarp.link.t]);
  await tap('#nav [data-a=wmap]'); await wait(200);
  await tap('.warscr [data-a=r_back]');
  if (await p.locator('.warscr').count()) await tap('.warscr [data-a=r_back]');
  await tap('#nav [data-a=more]'); await wait(200); await shot('more'); await tap('#sheet [data-a=r_leave]'); await tap('#sheet [data-a=title]'); await wait(700);
  await p.reload(); await tap('[data-a=online]'); await shot('door again');
  await tap('[data-a=r_local]'); await until(() => document.querySelector('.warscr'), 0, 'the realm opens again');
  await wait(300); await tap('[data-a=r_home]'); await until(() => moldwarp.G && !document.querySelector('.warscr'), 0, 'the burrow opens again');
  const now = await p.evaluate(() => [moldwarp.G.name, moldwarp.link.t]);
  ok(now[0] === was[0] && now[1] >= was[1] - 3, `alone: nothing was lost by leaving (${was} and ${now})`);
  ok(await p.evaluate(() => moldwarp.link.faults) === 0, 'alone: the picture never went astray');
  await shot('home again');
  await c.close();
}

(async () => {
  try { await alone(); } catch (e) { ok(false, e.message.split('\n')[0]); } finally { for (const b of open_) await b.close(); }
  console.log(bad ? `${bad} faults, screenshots in ${OUT}` : `all is well, screenshots in ${OUT}`);
  process.exit(bad ? 1 : 0);
})();
