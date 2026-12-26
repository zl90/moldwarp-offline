// The shared war: the way in, the running connection, and what happens when the map under the player changes.
// The realm runs inside this page.
import { $, esc, btn, on, sheet, hideSheet, toast, redraw, tickSheet } from './dom.js';
import { app, V } from './state.js';
import { ic } from './glyphs.js';
import { pic, paintAll } from './icons.js';
import { Link, localWire } from '../net/link.js';
import { Core } from '../realm/core.js';
import { growWorld } from '../realm/make.js';
import { newRealm, playersOf } from '../realm/state.js';
import { pack, unpack } from '../realm/pack.js';
import { useWorld } from '../world/dims.js';
import * as War from './war.js';
import * as Guild from './guild.js';
import * as Store from '../store.js';

const net = { core: null, clock: 0, pace: 1, opened: 0 };
const screen = h => { $('#screen').innerHTML = h; paintAll($('#screen')); };
const frame = (title, body) => screen(`<div class="full"><header>${btn(ic('left'), 'title', { aria: 'Back' })}<h2>${esc(title)}</h2></header><div class="body">${body}</div></div>`);
const waiting = t => screen(`<div class="full wait">${pic('f:mole')}<h1>${esc(t)}</h1><p id="far" class="dim"></p>${btn('Stop', 'online')}</div>`);

const localRealms = async () => (await Store.get('realms').catch(() => null)) || [];

// ---------- the door ----------
async function door() {
  await stop();
  const mine = await localRealms();
  frame('The war for the land', `<p>One world map, and you alone against the warlords. March your squads over any square, fight each battle blow by blow, and take the land from the warlords.</p>
  <h3>Your realms</h3>
  ${mine.map(r => `<div class="li">${btn(`<span class="grow"><b>${esc(r.name)}</b><small>${esc(r.sub)}</small></span>`, 'r_local', { k: r.id, cls: 'grow li' })}${btn(ic('close'), 'r_del', { k: r.id, cls: 'bad', aria: 'Delete this realm' })}</div>`).join('')}
  ${btn(mine.length ? 'Start another realm' : 'Start a realm here', 'r_new', { cls: 'pri wide' })}`);
}

// ---------- a realm inside this page ----------
const ioFor = id => ({
  save: (k, b) => Store.set(`realm:${id}:${k}`, b).catch(e => toast(`Could not save the realm: ${e.message}`, 2)), load: k => Store.get(`realm:${id}:${k}`).catch(() => null), drop: k => Store.del(`realm:${id}:${k}`).catch(() => {}),
  zip: b => b, log: t => console.warn(t),
});
let growing = 0;
async function newLocal() {
  await stop();
  const n = ++growing, seed = Math.floor(Math.random() * 1e9), g = growWorld(seed, 'pocket', 100);
  waiting('Raising the land…');
  await new Promise(r => { setTimeout(r, 40); });
  let s = g.next();
  while (!s.done) {
    const end = performance.now() + 30;
    while (!s.done && performance.now() < end) s = g.next();
    const e = $('#far');
    if (n !== growing || !e) return;
    if (!s.done) e.textContent = `Year ${Math.round(s.value * 100)} of 100`;
    await new Promise(r => { setTimeout(r, 0); });
  }
  const id = `r${Date.now().toString(36)}`, world = s.value, R = newRealm(world, { id, rules: { pvp: false, solo: true, size: 'pocket', cap: 1, window: 600 } }), io = ioFor(id);
  R.speed = 0;
  await io.save('world', pack(world));
  await io.save('realm', pack(R));
  await Store.set('realms', [{ id, name: world.name[0].toUpperCase() + world.name.slice(1), sub: 'No burrow yet', t: Date.now() }, ...await localRealms()]);
  if (n === growing) runLocal(world, R, io);
}
async function openLocal(id) {
  await stop();
  waiting('Unrolling the map…');
  const io = ioFor(id), [w, r] = await Promise.all([io.load('world'), io.load('realm')]);
  if (!w || !r) { toast('That realm is damaged and cannot be opened.', 2); door(); return; }
  try { const R = unpack(r); R.speed = 0; await runLocal(unpack(w), R, io); } catch (e) { console.error(e); stop(); door(); toast(`Could not open that realm: ${e.message}`, 2); }
}
async function runLocal(world, R, io) {
  useWorld(world);
  const core = new Core(R, world, io), me = playersOf(R)[0];
  await core.resume();
  net.core = core;
  const link = new Link(localWire(core, me ? me.id : 0));
  begin(link);
  link.wire.open(link);
  net.clock = setInterval(() => { if (!document.hidden) try { core.step(); } catch (e) { console.error(e); } }, 100);
}
async function saveLocal() {
  const c = net.core;
  if (!c) return;
  const me = playersOf(c.R)[0], l = await localRealms(), e = l.find(q => q.id === c.R.id);
  if (e) { e.sub = me ? `${me.n}, ${me.folk} folk, day ${Math.floor(c.R.t / 60) + 1}` : 'No burrow yet'; e.t = Date.now(); }
  await Promise.all([c.saveAll(), Store.set('realms', l.sort((a, b) => b.t - a.t))]);
}
async function dropLocal(id) {
  const n = await localRealms(), io = ioFor(id), r = await io.load('realm');
  await Store.set('realms', n.filter(q => q.id !== id));
  if (r) { const R = unpack(r); for (const s in R.sides) await io.drop(`b${s}`); for (const f of R.fights) await io.drop(`f${f.id}`); }
  await io.drop('world'); await io.drop('realm');
  hideSheet(); door();
}

// ---------- the running realm ----------
const line = up => { net.down = !up; $('#noline').hidden = up; };
let news = 0;
function begin(link) {
  app.link = link; line(true); net.want = null; news = 0;
  Guild.fresh();
  link.on = {
    role: m => { Guild.roleChanged(m); War.refresh(); }, club: () => { Guild.clubNews(); tickSheet(); War.refresh(); }, peers: Guild.peers, other: Guild.flash,
    welcome: () => { V.team = link.mine ? link.mine.team : ''; if (net.want) backTo(net.want, link.room); else if (!$('.warscr')) War.show(); },
    map: () => { V.team = link.mine ? link.mine.team : V.team; chatter(); War.refresh(); tickSheet(); },
    open: (G, m, again) => { net.opened++; net.want = m.kind === 'burrow' && m.side === link.side ? 'home' : { at: m.fight ? m.fight.at : (link.sideOf(m.side) || {}).seat }; app.showRoom(G, again); if (again) redraw(); },
    out: (m, was) => { net.want = null; app.closeRoom(m, was); },
    note: n => app.tell(n),
    speed: () => app.look(), stray: n => { if (n === 4) toast('The picture had to be fetched again more than once. If it goes on, reload the page.', 1); }, fault: () => toast('Something went wrong with the map. It is fetched again.', 2),
  };
}
function chatter() { // show a new word from somebody else, once
  const l = app.link.map.get('chat') || [], e = l[l.length - 1], first = news === 0;
  if (!e || e.id <= news) { if (first) news = 1; return; }
  news = e.id;
  if (!first && !$('#chatlog') && e.by !== app.link.self) toast(`${e.who}: ${e.txt.slice(0, 90)}`);
}
// Open a map: 'home', or { at: square } for a battle, an assault or a camp.
export async function goTo(where) {
  const link = app.link;
  if (!link) return false;
  const n = net.opened, r = where === 'home' ? await link.ask('enter', { r: 'home' }) : await link.ask('watch', where);
  if (r.why) { toast(r.why, 1); return false; }
  for (let k = 0; k < 1800 && net.opened === n && app.link === link && !net.down; k++) { // the answer can come before the map
    if (k === 30) toast('Fetching the map…');
    await new Promise(f => { setTimeout(f, 50); });
  }
  return net.opened !== n;
}
// The line was down. Open the same map again, or close it when it is not there any more.
async function backTo(where, was) {
  const link = app.link, over = was && was.fight && !was.fight.look && !link.all('f').some(f => f.id === was.fight.id);
  if ((!over && await goTo(where)) || app.link !== link || net.down || link.room !== was) return;
  net.want = null;
  if (!was) { War.show(); return; }
  link.leave();
  app.closeRoom({ why: over ? 'The battle ended while the line was down. The news tells who won.' : 'This came to an end while the line was down.' }, was);
}
function stop() {
  growing++;
  if (net.clock) clearInterval(net.clock);
  net.clock = 0;
  const l = app.link, saved = net.core ? saveLocal() : null;
  net.core = null; net.want = null; app.link = null; line(true);
  V.team = '';
  if (l) { l.on = {}; l.close(); }
  return saved; // a promise, or nothing
}
app.shut = stop;
app.saveRealm = saveLocal;
// Is this place open already, under the war map? A battle that began there since is another map.
function isOpen(l, where) {
  const r = l && l.room;
  if (!r || !app.G || l.G !== app.G) return false;
  if (where === 'home') return r.kind === 'burrow' && r.side === l.side;
  const f = l.all('f').find(q => q.at === where.at);
  if (f) return r.r === `f${f.id}`;
  return r.kind === 'burrow' ? (l.sideOf(r.side) || {}).seat === where.at : !!r.fight && !!r.fight.look && r.fight.at === where.at;
}
app.goTo = async where => {
  if (isOpen(app.link, where)) { app.closeMap(); return true; }
  const l = app.link, ok = await goTo(where);
  if (ok && app.link === l && l.room && app.G && $('.warscr')) app.closeMap(); // the same map came again, and that alone does not leave the war map
  return ok;
};
app.found = async (site, plan, name) => {
  const link = app.link, r = await link.ask('found', { sq: site.i, plan, name });
  if (r.why) { toast(r.why, 2); return; }
  hideSheet();
  if (net.core) { net.pace = 1; await saveLocal(); }
  if (!await goTo('home')) return;
  sheet(name, () => `<p>Seven moles, a cart, and a hill nobody has dug yet. The square is yours, and so are the squares around it.</p><p>Dig a shaft, get everyone under a roof, and brew something. When you have a squad with weapons, open <b>Realm</b> below and march over the map.</p><div class="row wrap gap">${btn('Begin', 'begin', { cls: 'pri' })}${btn('How the war works', 'r_help')}</div>`);
};
// Only a realm on this device can be paused.
app.pace = v => { if (!net.core) { toast('Everybody shares one clock here, so nobody can stop it.'); return; } if (v) net.pace = v; app.link.wire.send({ k: 'speed', v }); };
app.halt = () => app.pace(app.link.speed ? 0 : net.pace);
app.solo = () => !!net.core;
app.offline = () => !!net.down;
app.address = () => '';

on({
  online: door,
  r_new: newLocal, r_local: d => openLocal(d.k),
  r_del: d => sheet('Delete this realm?', () => `<p>The whole realm and your burrow in it will be gone for good.</p><div class="row gap">${btn('Delete it', 'r_dely', { k: d.k, cls: 'bad' })}${btn('No', 'close')}</div>`), r_dely: d => dropLocal(d.k),
  r_leave: () => sheet('Leave the realm?', () => `<p>The realm is saved, and waits for you.</p><div class="row gap">${btn('Leave', 'title', { cls: 'pri' })}${btn('Stay', 'close')}</div>`),
});
