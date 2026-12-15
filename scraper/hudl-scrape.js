// Hudl season scraper → Firebase-shaped JSON for the EHS stats site.
// Two ways to run it (same file):
//   A) Command line (Node 18+), no browser needed:
//        PowerShell:  $env:HUDL_COOKIE = '<cookie header value>'; node hudl-scrape.js 70786 3617996 ehs-2026-27
//        cmd.exe:     set HUDL_COOKIE=<cookie header value> && node hudl-scrape.js 70786 3617996 ehs-2026-27
//      Saves hudl-out/*.json, then uploads to Firebase (teams|plays|lineups/ehs-2026-27 only). Add --no-upload to skip.
//   B) Browser console on the Hudl stats page (signed in): paste the whole file, press Enter.
//      Downloads the same two Firebase files.
// Read-only toward Hudl: it only sends the requests Hudl's own pages send (GETs plus one read-only GraphQL query per video).

const IN_NODE = typeof window === 'undefined';
const ARGV = IN_NODE ? process.argv.slice(2).filter(x => !x.startsWith('--')) : [];
const NO_UPLOAD = IN_NODE && process.argv.includes('--no-upload');
const FIREBASE_URL = (IN_NODE && process.env.FIREBASE_URL) || 'https://ehs-jv-stats-default-rtdb.firebaseio.com';
const FIREBASE_SECRET = IN_NODE ? process.env.FIREBASE_SECRET || '' : ''; // optional, for when the rules stop allowing open writes
const urlParts = IN_NODE ? [] : (location.pathname.match(/teams\/(\d+)/) || []);
const TEAM = ARGV[0] || urlParts[1] || '70786';
const SEASON = ARGV[1] || (IN_NODE ? '' : new URLSearchParams(location.search).get('S')) || '3617996';
const SEASON_KEY = ARGV[2] || 'ehs-2026-27';
const TEAM_NAME = ARGV[3] || 'Essex Hornets Basketball 2026-27';
const PERIOD_MIN = +(IN_NODE ? process.env.PERIOD_MIN : 0) || 8; // high school quarters

async function get(path) {
  const url = 'https://www.hudl.com' + path;
  const res = await fetch(url, IN_NODE
    ? { headers: { cookie: process.env.HUDL_COOKIE || '', accept: 'application/json', 'user-agent': 'Mozilla/5.0' }, redirect: 'manual' }
    : { credentials: 'include', headers: { accept: 'application/json' } });
  const type = res.headers.get('content-type') || '';
  if (res.status !== 200 || !type.includes('json')) {
    throw new Error(`${res.status} ${type} from ${path}. If this is 302/401/HTML, your cookie is missing or expired: copy a fresh one.`);
  }
  return res.json();
}

// Video streams for one event (read-only GraphQL query, same one Hudl's player makes). Returns the CDN folder per camera angle.
async function getVideoStreams(eventId) {
  const id = IN_NODE ? Buffer.from('Video' + eventId).toString('base64') : btoa('Video' + eventId);
  const res = await fetch('https://www.hudl.com/api/graphql/query', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest', accept: 'application/json',
      ...(IN_NODE ? { cookie: process.env.HUDL_COOKIE || '', 'user-agent': 'Mozilla/5.0' } : {}) },
    ...(IN_NODE ? {} : { credentials: 'include' }),
    body: JSON.stringify({ query: 'query($id:ID!){ node(id:$id){ ... on Video { streams { name status thumbnailUrl } } } }', variables: { id } }),
  });
  if (!res.ok) throw new Error(`${res.status} from graphql`);
  const streams = (await res.json())?.data?.node?.streams || [];
  return streams.filter(st => st.status === 'Ready' && st.thumbnailUrl)
    .map(st => ({ name: st.name, base: st.thumbnailUrl.split('?')[0].replace(/[^/]*$/, '') }));
}

// ---------- pure transform (no network) ----------
const attrs = m => Object.fromEntries((m.attributes || []).map(a => [a.key, a.values || []]));
const COUNTERS = ['PTS', 'FGM', 'FGA', 'TWOM', 'TWOA', 'TPM', 'TPA', 'FTM', 'FTA', 'OREB', 'DREB', 'REB', 'AST', 'STL', 'BLK', 'PF', 'TO',
  'DEFL', 'CHG', 'PM', 'GS', 'TP', 'PoT', 'SCP', 'PiP', 'SLOB', 'SLOBscored', 'SLOBpts', 'BLOB', 'BLOBscored', 'BLOBpts', 'TIMEOUT'];
const blankLine = () => ({ ...Object.fromEntries(COUNTERS.map(k => [k, 0])), zones: {}, shotTypes: {} });
const PAINT = /Rim$|HighPaint$/; // matches Hudl's "points in the paint" exactly on the Rutland game
const TRANSITION_MS = 8000;

function buildGame(game, marks, nameOf, ourIds) {
  marks = [...marks].sort((a, b) => a.startTimeMs - b.startTimeMs);
  // Which tagged team number ("1"/"2") is us: Hudl's team1/team2 if present, else whoever's players are on our roster.
  const votes = { 1: 0, 2: 0 };
  for (const m of marks) { const a = attrs(m); const p = a.playerUserId?.[0]; if (p && a.team?.[0]) votes[a.team[0]] += ourIds.has(p) ? 1 : -1; }
  const US = votes[1] >= votes[2] ? '1' : '2';
  const sideOf = tm => tm ? (tm === US ? 'us' : 'opp') : null;
  const other = sd => sd === 'us' ? 'opp' : 'us';

  // Shot zone by markId, from Hudl's own court-zone grouping.
  const zoneOf = {};
  for (const tk of ['team1', 'team2']) for (const [z, shots] of Object.entries(game.locationStatistics?.[tk] || {}))
    if (Array.isArray(shots)) shots.forEach(sh => zoneOf[sh.markId] = z);

  const lines = {}; const line = id => (lines[id] ??= blankLine());
  const team = { us: blankLine(), opp: blankLine() };
  const byPeriod = { us: {}, opp: {} }; const per = (sd, P) => (byPeriod[sd][P] ??= blankLine());
  const add = (sd, pid, P, k, n = 1) => { team[sd][k] += n; per(sd, P)[k] += n; if (pid) line(pid)[k] += n; };
  const shotBucket = (obj, k, made) => { const [m, a] = (obj[k] || '0-0').split('-').map(Number); obj[k] = `${m + (made ? 1 : 0)}-${a + 1}`; };

  const onCourt = { us: new Set(), opp: new Set() };
  const seenSub = { us: false, opp: false };
  const plays = []; const unknownTypes = {};
  let period = 0;
  // Minutes: on-court video time while a period is running, scaled so each period = PERIOD_MIN.
  let running = !marks.some(m => attrs(m).type?.[0] === 'startPeriod'), lastT = marks[0]?.startTimeMs ?? 0;
  const periodMs = {}, playerMs = {}, lineups = {};
  const lineup = () => (lineups[[...onCourt.us].sort().join('|')] ??= { ms: {}, PF: 0, PA: 0 });

  // Possessions: who has the ball, how they got it, and what happened during it (for TP, PoT, SCP, SLOB/BLOB).
  let poss = null, prevPoss = null;
  const newPoss = (sd, how, t, madeBy) => { prevPoss = poss; poss = { side: sd, how, t, madeBy, oreb: false, inbound: null }; };

  for (const m of marks) {
    const a = attrs(m); const type = a.type?.[0]; const sd = sideOf(a.team?.[0]);
    const pid = a.playerUserId?.[0]; const res = a.result?.[0]; const sub = a.subType?.[0];
    const t = m.startTimeMs, clock = +(a.originalStartTimeMs?.[0] ?? t);
    if (running && t > lastT) {
      const dt = t - lastT, P = period || 1;
      periodMs[P] = (periodMs[P] || 0) + dt;
      for (const s2 of ['us', 'opp']) onCourt[s2].forEach(id => { (playerMs[id] ??= {})[P] = (playerMs[id][P] || 0) + dt; });
      if (onCourt.us.size) { const Lu = lineup(); Lu.ms[P] = (Lu.ms[P] || 0) + dt; }
    }
    lastT = t;
    if (type === 'startPeriod') { period++; running = true; poss = null; }
    if (type === 'endPeriod' || type === 'endGame') running = false;
    const P = period || 1;
    let pts = 0;

    if (type === 'substitution' && sd) {
      const ins = a.playerInUserId || [], outs = a.playerOutUserId || [];
      if (!seenSub[sd]) { seenSub[sd] = true; ins.forEach(id => line(id).GS = 1); }
      outs.forEach(id => onCourt[sd].delete(id)); ins.forEach(id => onCourt[sd].add(id));
    } else if (type === 'shot' && sd) {
      const three = sub === 'threePoint', made = res === 'make';
      add(sd, pid, P, 'FGA'); add(sd, pid, P, three ? 'TPA' : 'TWOA');
      const z = zoneOf[m.markId];
      if (pid) { if (z) shotBucket(line(pid).zones, z, made); (a.shotType || []).forEach(st => shotBucket(line(pid).shotTypes, st, made)); }
      if (z) shotBucket(team[sd].zones, z, made); (a.shotType || []).forEach(st => shotBucket(team[sd].shotTypes, st, made));
      if (made) {
        pts = three ? 3 : 2; add(sd, pid, P, 'FGM'); add(sd, pid, P, three ? 'TPM' : 'TWOM');
        if (z && PAINT.test(z)) add(sd, pid, P, 'PiP', pts);
        const as = a.assistUserId?.[0]; if (as) add(sd, as, P, 'AST');
      }
    } else if (type === 'freeThrow' && sd) {
      add(sd, pid, P, 'FTA'); if (res === 'make') { pts = 1; add(sd, pid, P, 'FTM'); }
    } else if (type === 'rebound' && sd) {
      const off = a.side?.[0] === 'offense';
      add(sd, pid, P, off ? 'OREB' : 'DREB'); add(sd, pid, P, 'REB');
      if (off) { if (!poss || poss.side !== sd) newPoss(sd, 'oreb', clock); poss.oreb = true; } else newPoss(sd, 'dreb', clock);
    } else if (type === 'turnover' && sd) {
      add(sd, pid, P, 'TO'); if (!poss || poss.side === sd || poss.how !== 'to') newPoss(other(sd), 'to', clock);
    } else if (type === 'steal' && sd) {
      add(sd, pid, P, 'STL'); if (!poss || poss.side !== sd) newPoss(sd, 'to', clock);
    } else if (type === 'block' && sd) add(sd, pid, P, 'BLK');
    else if (type === 'foul' && sd) add(sd, pid, P, 'PF');
    else if (type === 'deflection' && sd) add(sd, pid, P, 'DEFL');
    else if (type === 'chargeTaken' && sd) add(sd, pid, P, 'CHG');
    else if (type === 'timeout' && sd) add(sd, null, P, 'TIMEOUT');
    else if (type === 'inbound' && sd) {
      if (!poss || poss.side !== sd) newPoss(sd, 'inbound', clock);
      if (sub === 'sideline' || sub === 'baseline') { const K = sub === 'sideline' ? 'SLOB' : 'BLOB'; add(sd, null, P, K); poss.inbound = { K, scored: false }; }
    } else if (type === 'wonTip' && sd) newPoss(sd, 'tip', clock);
    else if (type && !['startPeriod', 'endPeriod', 'endGame', 'problemReport', 'jumpBall', 'outOfBounds', 'substitution'].includes(type) && pid) {
      line(pid)[`hudl_${type}`] = (line(pid)[`hudl_${type}`] || 0) + 1; unknownTypes[type] = 1;
    }

    let pAt = poss; // possession this mark belongs to (before a make hands the ball over)
    if (pts) {
      // Free throws after a make (and-one) or a run of FTs belong to the possession before the "make" switch.
      if (poss && poss.side !== sd && poss.how === 'make' && poss.madeBy === sd && prevPoss?.side === sd) { poss = prevPoss; }
      if (!poss || poss.side !== sd) newPoss(sd, 'unknown', clock);
      pAt = poss;
      add(sd, pid, P, 'PTS', pts);
      if (poss.oreb) add(sd, pid, P, 'SCP', pts);
      if (poss.how === 'to') add(sd, pid, P, 'PoT', pts);
      if ((poss.how === 'dreb' || poss.how === 'to') && clock - poss.t <= TRANSITION_MS) add(sd, pid, P, 'TP', pts);
      if (poss.inbound) { const K = poss.inbound.K; add(sd, null, P, `${K}pts`, pts); if (!poss.inbound.scored) { poss.inbound.scored = true; add(sd, null, P, `${K}scored`); } }
      // shortcut: +/-, minutes and lineups rely on Hudl's substitution tags being complete
      for (const s2 of ['us', 'opp']) onCourt[s2].forEach(id => line(id).PM += s2 === sd ? pts : -pts);
      if (onCourt.us.size) lineup()[sd === 'us' ? 'PF' : 'PA'] += pts;
      newPoss(other(sd), 'make', clock, sd);
    }
    if (!['startPeriod', 'endPeriod', 'endGame', 'problemReport'].includes(type)) plays.push({
      type, sub: sub || null, result: res || null, side: sd, period,
      player: pid ? nameOf(pid) : null, assist: a.assistUserId?.[0] ? nameOf(a.assistUserId[0]) : null,
      zone: zoneOf[m.markId] || null, x: a.startLocationX ? +a.startLocationX[0] : null, y: a.startLocationY ? +a.startLocationY[0] : null,
      shotType: a.shotType || null, reboundSide: type === 'rebound' ? a.side?.[0] || null : null,
      possession: pAt?.how || null, secondChance: !!pAt?.oreb, inbound: pAt?.inbound?.K || null,
      transition: !!(pAt && (pAt.how === 'dreb' || pAt.how === 'to') && clock - pAt.t <= TRANSITION_MS),
      pts, scoreUs: team.us.PTS, scoreOpp: team.opp.PTS,
      lineupIn: type === 'substitution' ? (a.playerInUserId || []).map(nameOf) : null,
      lineupOut: type === 'substitution' ? (a.playerOutUserId || []).map(nameOf) : null,
      videoStartMs: m.startTimeMs, videoEndMs: m.endTimeMs, eventId: m.eventId, markId: m.markId,
    });
  }

  const toMin = msByP => Math.round(Object.entries(msByP || {}).reduce((s, [P, ms]) => s + (periodMs[P] ? ms / periodMs[P] * PERIOD_MIN : 0), 0) * 10) / 10;
  // Row format: the classic keys the site already reads (FG "m-a" etc.), then every raw counter.
  const row = (L, extra = {}) => ({
    PTS: L.PTS, REB: L.REB, AST: L.AST, STL: L.STL, BLK: L.BLK, PF: L.PF, TO: L.TO,
    FG: `${L.FGM}-${L.FGA}`, '3PT': `${L.TPM}-${L.TPA}`, FT: `${L.FTM}-${L.FTA}`, '2PT': `${L.TWOM}-${L.TWOA}`,
    ...Object.fromEntries(Object.entries(L).filter(([k]) => !['FGM', 'FGA', 'TPM', 'TPA', 'FTM', 'FTA', 'TWOM', 'TWOA'].includes(k)
      && !/^(SLOB|BLOB|TIMEOUT)/.test(k))),
    ...extra,
  });
  const players = {}, opponentPlayers = {};
  for (const [id, L] of Object.entries(lines)) {
    (ourIds.has(id) ? players : opponentPlayers)[nameOf(id)] = row(L, { MIN: toMin(playerMs[id]), jersey: nameOf.jersey(id) });
  }
  const teamRow = sd => {
    const T = team[sd];
    return { ...row(T), SLOB: T.SLOB, SLOBscored: T.SLOBscored, SLOBpts: T.SLOBpts, BLOB: T.BLOB, BLOBscored: T.BLOBscored, BLOBpts: T.BLOBpts,
      TIMEOUT: T.TIMEOUT, POSS: Math.round((T.FGA - T.OREB + T.TO + 0.475 * T.FTA) * 10) / 10,
      byPeriod: Object.fromEntries(Object.entries(byPeriod[sd]).map(([P, L]) => [`P${P}`, { ...row(L), SLOB: L.SLOB, SLOBpts: L.SLOBpts, BLOB: L.BLOB, BLOBpts: L.BLOBpts }])) };
  };
  const ts = Date.parse(game.dateScheduled);
  return {
    key: String(ts),
    log: { date: new Date(ts).toISOString(), timestamp: ts, score: `${team.us.PTS}-${team.opp.PTS}`,
      scrimmage: /scrimmage/i.test(game.gameType || ''), isHome: !!game.isHome, gameType: game.gameType || null,
      hudlGameId: game.uniqueGameId, players, opponentPlayers, teamStats: { us: teamRow('us'), opp: teamRow('opp') },
      // kept so the site's existing team-total row (REB/TO) still matches Hudl
      teamRebTo: { us: { OREB: team.us.OREB - sumOf(players, 'OREB'), DREB: team.us.DREB - sumOf(players, 'DREB'), TO: team.us.TO - sumOf(players, 'TO') } } },
    plays, unknownTypes,
    lineups: Object.entries(lineups).map(([k, v]) => ({ players: k.split('|').map(nameOf), MIN: toMin(v.ms),
      PF: v.PF, PA: v.PA, PM: v.PF - v.PA })).sort((a, b) => b.MIN - a.MIN),
  };
}
const sumOf = (rows, k) => Object.values(rows).reduce((s, r) => s + (r[k] || 0), 0);

function buildSeason(season, games, teamId = TEAM) {
  const people = {};
  for (const r of season.rosters || []) for (const p of r.players || []) people[p.userId] = { ...p, teamId: r.teamId };
  // Hudl has some names in lowercase; names are the Firebase keys, so they must match across seasons.
  const nameOf = id => people[id]?.fullName?.replace(/\b\w/g, c => c.toUpperCase()) || `Unknown ${id}`;
  nameOf.jersey = id => people[id]?.jersey ?? null;
  const ourIds = new Set(Object.values(people).filter(p => p.teamId === teamId).map(p => p.userId));
  const opponentOf = uid => (season.teams || []).find(t => t.teamId !== teamId && (t.events || []).some(e => e.uniqueGameId?.split('-')[0] === uid.split('-')[0]))?.name || null;

  const gameLogs = {}, plays = {}, lineups = {}, unknown = {};
  for (const g of games) {
    const marks = (g.reportBreakdowns || []).flatMap(b => b.reportMarks || []);
    if (!marks.length) continue;
    const b = buildGame(g, marks, nameOf, ourIds);
    b.log.opponent = (g.team1?.teamId === teamId ? g.team2?.schoolName : g.team1?.teamId ? g.team1?.schoolName : null) || opponentOf(g.uniqueGameId);
    gameLogs[b.key] = b.log; plays[b.key] = b.plays; lineups[b.key] = b.lineups; Object.assign(unknown, b.unknownTypes);
  }
  // Running record, regular-season games only, in date order (the site shows it per game).
  let w = 0, l = 0;
  for (const k of Object.keys(gameLogs).sort()) {
    const g = gameLogs[k]; if (g.scrimmage) { g.record = `${w}-${l}`; continue; }
    const [us, them] = g.score.split('-').map(Number); us > them ? w++ : l++; g.record = `${w}-${l}`;
  }
  const playerMetadata = {};
  for (const p of Object.values(people)) if (p.teamId === teamId)
    playerMetadata[nameOf(p.userId)] ={ jersey: p.jersey || null, position: p.position || null, hudlUserId: p.userId };
  return {
    team: { teamName: TEAM_NAME, record: `${w}-${l}`, lastUpdated: new Date().toISOString(), seasonEnded: false,
      hudl: { teamId, seasonId: season.seasonId }, playerMetadata, gameLogs },
    plays, lineups, unknownTypes: Object.keys(unknown),
  };
}

// ---------- fetch + save ----------
async function main() {
  if (IN_NODE && !process.env.HUDL_COOKIE) throw new Error('Set HUDL_COOKIE first (see the top of this file).');
  const season = await get(`/reports/teams/${TEAM}/season/${SEASON}`);
  const ours = (season.teams || []).find(t => t.teamId === TEAM);
  const eventIds = [...new Set([...(season.eventIds || []), ...(ours?.events || []).map(e => e.eventId)])];
  const raw = { season, events: {} };
  const byGame = {};
  for (const id of eventIds) {
    let arr; try { arr = await get(`/reports/teams/${TEAM}/season/${SEASON}/events?eventIds=${id}`); }
    catch (e) { console.warn(`skip event ${id}: ${e.message}`); continue; }
    raw.events[id] = arr;
    for (const g of arr || []) {
      const n = (g.reportBreakdowns || []).reduce((s, b) => s + (b.reportMarks || []).length, 0);
      const gid = (g.uniqueGameId || id).split('-')[0];
      if (n && (!byGame[gid] || n > byGame[gid].n)) byGame[gid] = { n, g }; // same game can have 2 video events; keep the tagged one
    }
  }
  const out = buildSeason(season, Object.values(byGame).map(x => x.g));
  const videos = {};
  for (const id of eventIds) {
    try { const v = await getVideoStreams(id); if (v.length) videos[id] = v; }
    catch (e) { console.warn(`no video info for event ${id}: ${e.message}`); }
  }
  const summary = `${Object.keys(out.team.gameLogs).length} tagged games, record ${out.team.record}, ${eventIds.length} events checked` +
    (out.unknownTypes.length ? `, unmapped tag types kept as hudl_*: ${out.unknownTypes.join(', ')}` : '');
  // Firebase rejects keys that are empty or contain . $ # [ ] /
  const fbSafe = v => Array.isArray(v) ? v.map(fbSafe) : v && typeof v === 'object'
    ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/[.$#\[\]\/]/g, '_') || '_', fbSafe(x)])) : v;
  const files = { 'firebase-team.json': out.team, 'firebase-plays.json': out.plays, 'firebase-lineups.json': out.lineups, 'firebase-videos.json': videos };

  if (IN_NODE) {
    const fs = await import('node:fs');
    fs.mkdirSync('hudl-out/raw', { recursive: true });
    for (const [f, v] of Object.entries(files)) fs.writeFileSync(`hudl-out/${f}`, JSON.stringify(fbSafe(v), null, 2));
    fs.writeFileSync('hudl-out/raw/season.json', JSON.stringify(raw.season));
    for (const [id, v] of Object.entries(raw.events)) fs.writeFileSync(`hudl-out/raw/event-${id}.json`, JSON.stringify(v));
  } else {
    for (const [f, v] of Object.entries(files)) Object.assign(document.createElement('a'),
      { href: URL.createObjectURL(new Blob([JSON.stringify(fbSafe(v), null, 2)], { type: 'application/json' })), download: f }).click();
  }
  if (!NO_UPLOAD) await upload(fbSafe(out.team), fbSafe(out.plays), fbSafe(out.lineups), fbSafe(videos));
  console.log('Done: ' + summary);
  for (const g of Object.values(out.team.gameLogs)) console.log(`  ${g.date.slice(0, 10)} vs ${g.opponent}: ${g.score}  (compare with Hudl's PF-PA for that game)`);
}

// Writes ONLY teams/<season>, plays/<season>, lineups/<season>, videos/<season>. Never the root, never another season.
async function fbWrite(method, path, body) {
  if (!/^(teams|plays|lineups|videos)\/ehs-\d{4}-\d{2}$/.test(path)) throw new Error(`Refusing to write outside a season node: ${path}`);
  const res = await fetch(`${FIREBASE_URL}/${path}.json${FIREBASE_SECRET ? `?auth=${encodeURIComponent(FIREBASE_SECRET)}` : ''}`,
    { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Firebase ${method} ${path} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}
async function upload(team, plays, lineups, videos) {
  const { playerMetadata, ...rest } = team;
  // PATCH with deep paths so anything added by hand (e.g. classOf) survives re-runs.
  const patch = { ...rest };
  for (const [name, meta] of Object.entries(playerMetadata)) for (const [k, v] of Object.entries(meta)) if (v != null) patch[`playerMetadata/${name}/${k}`] = v;
  await fbWrite('PATCH', `teams/${SEASON_KEY}`, patch);
  await fbWrite('PUT', `plays/${SEASON_KEY}`, plays);
  await fbWrite('PUT', `lineups/${SEASON_KEY}`, lineups);
  if (Object.keys(videos).length) await fbWrite('PUT', `videos/${SEASON_KEY}`, videos); // skip so a failed lookup never wipes saved links
  console.log(`Uploaded to ${FIREBASE_URL}: teams/${SEASON_KEY}, plays/${SEASON_KEY}, lineups/${SEASON_KEY}, videos/${SEASON_KEY}`);
}

if (IN_NODE && typeof module !== 'undefined') module.exports = { buildSeason, buildGame, fbWrite };
if (!(IN_NODE && process.env.HUDL_NO_RUN)) main().catch(e => { console.error('Failed: ' + e.message); if (IN_NODE) process.exitCode = 1; });
