// Prints the Cookie header for www.hudl.com, read from Zen's cookie store (Firefox format), so the
// background update never needs a pasted cookie. Works while Zen is open (reads a copy of the files).
// Usage: node get-cookie.js   -> prints "name=value; ..." or exits 1 with a reason on stderr.
const fs = require('fs'), path = require('path'), os = require('os');
const { DatabaseSync } = require('node:sqlite');

const APPDATA = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
const roots = [path.join(APPDATA, 'zen', 'Profiles'), path.join(APPDATA, 'Mozilla', 'Firefox', 'Profiles')];
const fail = msg => { console.error('get-cookie: ' + msg); process.exit(1); };

// Newest cookie store across Zen (then Firefox) profiles: the one in use.
const stores = roots.flatMap(r => fs.existsSync(r) ? fs.readdirSync(r).map(d => path.join(r, d, 'cookies.sqlite')) : [])
  .filter(f => fs.existsSync(f))
  .map(f => ({ f, t: Math.max(...[f, f + '-wal'].filter(fs.existsSync).map(x => fs.statSync(x).mtimeMs)) }))
  .sort((a, b) => b.t - a.t);
if (!stores.length) fail('no Zen/Firefox cookies.sqlite found under ' + roots.join(' or '));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hudl-ck-'));
try {
  for (const ext of ['', '-wal']) if (fs.existsSync(stores[0].f + ext)) fs.copyFileSync(stores[0].f + ext, path.join(tmp, 'cookies.sqlite' + ext));
  const db = new DatabaseSync(path.join(tmp, 'cookies.sqlite'));
  const rows = db.prepare(`SELECT name, value, host, expiry FROM moz_cookies
    WHERE host IN ('hudl.com', '.hudl.com', 'www.hudl.com', '.www.hudl.com') ORDER BY length(host) ASC`).all();
  db.close();
  const now = Date.now();
  const live = rows.filter(r => { const ms = r.expiry > 1e11 ? r.expiry : r.expiry * 1000; return !r.expiry || ms > now; }); // expiry is s or ms depending on version
  const jar = new Map(); for (const r of live) jar.set(r.name, r.value); // longer (more specific) host wins
  if (!jar.size) fail('no live hudl.com cookies in ' + stores[0].f + '. Open hudl.com in Zen and log in.');
  process.stdout.write([...jar].map(([k, v]) => `${k}=${v}`).join('; '));
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
