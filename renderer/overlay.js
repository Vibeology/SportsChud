// Mini scoreboard page. It only reads data: the same live feed as the main window (games:get / games:update),
// the followed teams and ticker settings (settings:get / settings:update) and the standings (for the ticker's
// record line). main.js owns the window size; this page only reports how tall its content is.
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let games = [];
let follows = [];
let tickerOn = true;
let tickerSpeed = 'normal';
let scale = 1;

const isFollowed = (g, team) => follows.some((f) => f.league === g.league && String(f.teamId) === team.id);

// "2nd Period" -> "2nd", "3rd Quarter" -> "3rd", "Overtime" -> "OT": the window can be narrow
function periodText(g) {
  return String(g.label || '')
    .replace(/ Period| Quarter/, '')
    .replace(/^End of /, 'End ')
    .replace('Overtime', 'OT')
    .replace('Shootout', 'SO');
}

function liveBlock(g) {
  const clock = g.kind !== 'baseball' && !g.isBreak && g.clock ? g.clock : ''; // baseball has no game clock
  const away = g.away.score, home = g.home.score;
  const team = (t, other) => `
    <div class="t ${isFollowed(g, t) ? 'fol' : ''}">
      <img src="${esc(t.logo)}" alt="" />
      <span class="ab">${esc(t.abbr)}</span>
      <b class="sc ${t.score > other ? 'lead' : ''}">${esc(t.score)}</b>
    </div>`;
  return `<div class="g" style="--a:${esc(g.away.color || '#7c8cff')};--h:${esc(g.home.color || '#3de0c0')}">
    <div class="teams">${team(g.away, home)}${team(g.home, away)}</div>
    <div class="st"><span class="lbl"><i class="dot"></i>${esc(periodText(g))}</span>${clock ? `<span class="clk">${esc(clock)}</span>` : ''}</div>
  </div>`;
}

// The next game still to start, shown when nothing is live
function nextText() {
  const next = games
    .filter((g) => g.state === 'pre' && new Date(g.date) > Date.now())
    .sort((a, b) => new Date(a.date) - new Date(b.date))[0];
  if (!next) return '';
  return `Next: ${next.away.abbr} @ ${next.home.abbr} · ${whenShort(next.date)}`;
}

function whenShort(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/* ---------- Sports ticker ---------- */
// One lane per followed team. A lane holds "auto" items made from the live feed and standings (live score, last
// result, next game, record and place in the table) followed by the team's own messages from Settings > Ticker.
// Per team (all optional, missing = default): follow.ticker = { on: true, auto: true, messages: [] }.
const SPEED_REM = { slow: 2, normal: 3.2, fast: 5 }; // rem per second; a rem scales with the window, so the pace looks the same at any size
const MAX_MESSAGES = 10;
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

let standing = {};          // "league:teamId" -> { record, rank, group, clincher }
const standingLoaded = {};  // league -> when it was last asked for (ms)
const STANDING_EVERY = 10 * 60000;

async function loadStandings() {
  const keys = [...new Set(follows.filter((f) => (f.ticker || {}).on !== false && (f.ticker || {}).auto !== false).map((f) => f.league))];
  let changed = false;
  await Promise.all(keys.map(async (key) => {
    if (Date.now() - (standingLoaded[key] || 0) < STANDING_EVERY) return;
    standingLoaded[key] = Date.now();
    try {
      const r = await api.standings(key);
      if (!r || !r.ok) { standingLoaded[key] = Date.now() - STANDING_EVERY + 60000; return; } // retry in a minute
      for (const grp of r.groups || []) {
        grp.rows.forEach((row, i) => {
          const k = `${key}:${row.teamId}`;
          if (standing[k] && standing[k].group !== grp.name && standing[k].fromGroup) return; // first table wins, like Standings
          const s = row.stats || {};
          standing[k] = { record: String(s.overall || s.record || ''), rank: i + 1, group: grp.name, clincher: row.clincher || '', fromGroup: true };
        });
      }
      changed = true;
    } catch (_) { standingLoaded[key] = Date.now() - STANDING_EVERY + 60000; }
  }));
  if (changed) renderTicker();
}

const sideOf = (g, f) => (g.home.id === String(f.teamId) ? g.home : g.away);
const teamGames = (f) => games.filter((g) => g.league === f.league && (g.home.id === String(f.teamId) || g.away.id === String(f.teamId)));

// A team's lane: [{ cls, html }]
function laneItems(f) {
  const t = f.ticker || {};
  const items = [];
  if (t.auto !== false) {
    const mine = teamGames(f);
    for (const g of mine.filter((x) => x.state === 'in').sort((a, b) => new Date(a.date) - new Date(b.date))) {
      // no game clock here on purpose: it would change every poll and restart the scroll each time
      items.push({ cls: 'live', html: `<b>LIVE</b> ${esc(g.away.abbr)} ${esc(g.away.score)} – ${esc(g.home.score)} ${esc(g.home.abbr)} · ${esc(periodText(g))}` });
    }
    const last = mine.filter((x) => x.state === 'post').sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    if (last) {
      const me = sideOf(last, f), other = me === last.home ? last.away : last.home;
      const res = me.score > other.score ? 'W' : me.score < other.score ? 'L' : 'T';
      items.push({ cls: '', html: `Final: ${esc(last.away.abbr)} ${esc(last.away.score)} – ${esc(last.home.score)} ${esc(last.home.abbr)} (${res})` });
    }
    const next = mine.filter((x) => x.state === 'pre' && new Date(x.date) > Date.now()).sort((a, b) => new Date(a.date) - new Date(b.date))[0];
    if (next) {
      const home = next.home.id === String(f.teamId);
      const opp = home ? next.away : next.home;
      items.push({ cls: '', html: `Next: ${home ? 'vs' : '@'} ${esc(opp.name)} · ${esc(whenShort(next.date))}` });
    }
    const st = standing[`${f.league}:${f.teamId}`];
    if (st && (st.record || st.group)) {
      const parts = [];
      if (st.record) parts.push(esc(st.record));
      if (st.group) parts.push(`${ordinal(st.rank)} in ${esc(st.group)}`);
      items.push({ cls: '', html: parts.join(' · ') + (st.clincher ? ` (${esc(st.clincher)})` : '') });
    }
  }
  for (const m of (Array.isArray(t.messages) ? t.messages : []).slice(0, MAX_MESSAGES)) {
    const text = String(m || '').trim().slice(0, 200);
    if (text) items.push({ cls: 'mine', html: esc(text) });
  }
  return items;
}

// A team's color for its badge: from a game it is in, otherwise the amber accent
function laneColor(f) {
  const g = teamGames(f)[0];
  return (g && sideOf(g, f).color) || f.color || '#ffc24d';
}

const lanes = new Map(); // "league:teamId" -> { el, track, win, sig }

function setDuration(l) {
  const rem = SPEED_REM[tickerSpeed] || SPEED_REM.normal;
  const pxPerSec = rem * 16 * scale;
  // the text crosses the lane once: it starts one lane-width to the right and ends fully off the left side
  const dist = l.win.clientWidth + l.track.offsetWidth;
  l.el.style.setProperty('--dur', `${Math.max(6, dist / pxPerSec).toFixed(1)}s`);
}

function renderTicker() {
  const box = $('#ticker');
  const want = tickerOn
    ? follows
        .filter((f) => (f.ticker || {}).on !== false)
        .map((f) => ({ f, key: `${f.league}:${f.teamId}`, items: laneItems(f) }))
        .filter((l) => l.items.length)
    : [];
  // lanes that are gone (team unfollowed, switched off, nothing to say)
  for (const [key, l] of lanes) {
    if (!want.some((w) => w.key === key)) { l.el.remove(); lanes.delete(key); }
  }
  box.hidden = !want.length;
  for (const w of want) {
    const html = w.items.map((i) => `<span class="it ${i.cls}">${i.html}</span>`).join('<i class="sep">◆</i>');
    const sig = `${w.f.logo}|${w.f.abbr || w.f.name}|${laneColor(w.f)}|${html}|${tickerSpeed}`;
    let l = lanes.get(w.key);
    if (!l) {
      const el = document.createElement('div');
      el.className = 'lane';
      el.innerHTML = '<div class="who"><img alt="" /><span></span></div><div class="win"><div class="track"></div></div>';
      l = { el, win: el.querySelector('.win'), track: el.querySelector('.track'), sig: '' };
      el.querySelector('img').onerror = function () { this.style.visibility = 'hidden'; };
      lanes.set(w.key, l);
    }
    if (l.sig !== sig) { // only a lane whose text changed is redrawn, so the others keep scrolling undisturbed
      l.sig = sig;
      l.el.style.setProperty('--c', laneColor(w.f));
      l.el.querySelector('img').src = w.f.logo || '';
      l.el.querySelector('img').style.visibility = '';
      l.el.querySelector('.who span').textContent = w.f.abbr || String(w.f.name || '').slice(0, 3).toUpperCase();
      l.track.innerHTML = html;
      l.needsDur = true;
    }
  }
  // keep the lanes in the order the teams are followed; only touch the DOM when that order is wrong
  const order = want.map((w) => lanes.get(w.key).el);
  if (order.some((el, i) => box.children[i] !== el) || box.children.length !== order.length) order.forEach((el) => box.appendChild(el));
  for (const l of lanes.values()) if (l.needsDur) { l.needsDur = false; setDuration(l); }
  layout();
}

/* ---------- Layout ---------- */
function render() {
  const live = games.filter((g) => g.state === 'in').sort((a, b) => new Date(a.date) - new Date(b.date));
  $('#glist').innerHTML = live.length
    ? live.map(liveBlock).join('')
    : `<div class="empty"><b>No live games</b>${esc(nextText())}</div>`;
  // A logo that fails to load is just hidden (inline handlers are blocked by the page's CSP)
  $('#glist').querySelectorAll('img').forEach((img) => { img.onerror = () => { img.style.visibility = 'hidden'; }; });
  renderTicker();
}

// The window can be any size. 1 = the default width (270 px); text, logos and spacing are all in rem, so setting
// --s scales the whole page with the window's width. The title bar and ticker lanes are always shown, so in a
// short window the scale is also held down until they fit with a little room left for the games.
const BASE_W = 270;
let appliedScale = 1;
let durTimer = null;
function applyScale() {
  let s = Math.min(3, Math.max(0.8, window.innerWidth / BASE_W));
  const t = $('#ticker');
  const chromeRem = ($('#bar').offsetHeight + (t.hidden ? 0 : t.offsetHeight)) / (16 * appliedScale);
  s = Math.max(0.4, Math.min(s, (window.innerHeight - 12) / ((chromeRem + 2.5) * 16)));
  s = Math.round(s * 1000) / 1000;
  if (s === appliedScale) return;
  appliedScale = scale = s;
  document.documentElement.style.setProperty('--s', String(s));
  clearTimeout(durTimer); // the lanes' pace depends on the scale: recompute once it settles
  durTimer = setTimeout(() => { for (const l of lanes.values()) setDuration(l); }, 150);
}

// Scrollable only when the games don't fit (a drag area would swallow the mouse wheel)
function layout() {
  applyScale();
  const g = $('#games');
  g.classList.toggle('scrolls', $('#glist').offsetHeight > g.clientHeight + 1);
}

// Tell main.js how tall the content wants to be: it hugs it until the user drags the bottom edge to their own height
let sizeQueued = false;
function reportSize() {
  if (sizeQueued) return;
  sizeQueued = true;
  requestAnimationFrame(() => {
    sizeQueued = false;
    const t = $('#ticker');
    const h = 8 /* frame padding */ + 2 /* card border */ + $('#bar').offsetHeight + $('#glist').offsetHeight + (t.hidden ? 0 : t.offsetHeight);
    api.overlaySize(Math.ceil(h));
    layout();
  });
}

async function loadSettings() {
  try {
    const s = await api.getSettings();
    applySettings(s);
  } catch (_) {}
}
function applySettings(s) {
  follows = (s && s.follows) || [];
  tickerOn = !s || s.tickerEnabled !== false;
  tickerSpeed = s && SPEED_REM[s.tickerSpeed] ? s.tickerSpeed : 'normal';
}

(async function init() {
  $('#open').onclick = () => api.showMain();
  $('#close').onclick = () => api.setOverlay(false);
  $('#fit').onclick = () => api.overlayFit();
  applyScale();
  window.addEventListener('resize', layout);
  await loadSettings();
  try { games = await api.getGames(); } catch (_) {}
  render();
  loadStandings();
  const ro = new ResizeObserver(reportSize);
  [$('#glist'), $('#bar'), $('#ticker')].forEach((el) => ro.observe(el));
  reportSize();
  api.onGames(async (g) => {
    games = g;
    await loadSettings(); // picks up teams followed or unfollowed since the last update
    render();
    loadStandings();
  });
  // Settings > Ticker edits show up straight away
  api.onSettings((s) => {
    applySettings(s);
    for (const k of Object.keys(standingLoaded)) delete standingLoaded[k]; // a changed team list may need new tables
    render();
    loadStandings();
  });
  setInterval(render, 60000); // keeps "Next:" times current when nothing is live
  setInterval(loadStandings, STANDING_EVERY);
})();
