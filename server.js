// Atlas CRM — one CRM application, two storage engines.
// Every API call runs against PostgreSQL AND MongoDB and returns both
// outcomes; the UI shows the engine you picked and the query inspector
// compares the two.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BSON } from 'mongodb';
import { config } from './src/config.js';
import { connectMongo, getDb, traceMongo } from './src/db/mongo.js';
import { getPool, tracePg, previewPg } from './src/db/postgres.js';
import { NotImplemented, isTodoFn, isTodoValue, TODO, Lab } from './src/todo.js';
import { makeCustomer, makeInteraction, makeLead, reviveDates, rng, INTERACTION_TYPES, CITIES, INTERESTS, ACCOUNT_MANAGERS, CUSTOMER_TAGS, PREFERENCE_OPTIONS, loyaltyTier, DATA_MODEL } from './src/data/generator.js';
import * as customerDal from './src/sql/customerDal.js';
import * as interactionsDal from './src/sql/interactionsDal.js';
import * as sqlRepo from './src/crm/sqlRepo.js';
import * as mongoRepo from './src/crm/mongoRepo.js';
import { state, saveState, sqlDal, sqlDalFile, sqlSchemaVersion, resetLeads, SQL_VERSIONS } from './src/leadsState.js';
import { summarizeExplain } from './src/explain.js';
import { LABS, STEPS, PREVIEW, SAMPLE as PSAMPLE, sampleLead, stepCode } from './src/steps.js';
import { recordCommands } from './src/recorder.js';
import { seed } from './src/seed.js';
import { readState, isSolved, setSolved, clearSolved } from './src/state.js';

// Attendee code (src/labs) or reference solutions (src/solutions)
import * as L1 from './src/labs/lab1-object-mapping.js';
import * as L2 from './src/labs/lab2-iteration.js';
import * as L3 from './src/labs/lab3-read-performance.js';
import * as L4 from './src/labs/lab4-schema-on-read.js';
import * as L5 from './src/labs/lab5-indexes.js';
import * as S1 from './src/solutions/lab1-object-mapping.js';
import * as S2 from './src/solutions/lab2-iteration.js';
import * as S3 from './src/solutions/lab3-read-performance.js';
import * as S4 from './src/solutions/lab4-schema-on-read.js';
import * as S5 from './src/solutions/lab5-indexes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const solution = config.labMode === 'solution';
const LAB_DIR = solution ? 'src/solutions' : 'src/labs';

// Each lab function resolves at call time: the attendee's code, or the
// reference solution when running `npm run demo` or when the attendee clicked
// "Solve it for me" for that step in the Setup panel.
const STEP_OF_FN = Object.fromEntries(Object.entries(STEPS).filter(([, s]) => s.fn).map(([id, s]) => [`${s.lab}:${s.fn}`, id]));
const STEP_OF = Object.fromEntries(Object.entries(STEPS).filter(([, s]) => s.scenario).map(([id, s]) => [s.scenario, id]));
// Your own code always wins: a solved step only uses the reference solution
// while your function still throws Lab.todo(...).
function labProxy(n, mine, ref) {
  return new Proxy({}, {
    get(_, name) {
      const step = STEP_OF_FN[`${n}:${String(name)}`];
      if (solution) return ref[name];
      return step && isSolved(step) && isTodoFn(mine[name]) ? ref[name] : mine[name];
    },
  });
}
const lab1 = labProxy(1, L1, S1);
const lab2 = labProxy(2, L2, S2);
const lab3 = labProxy(3, L3, S3);
const lab4 = labProxy(4, L4, S4);
const lab5 = {
  get scenarios() {
    const out = {};
    for (const key of Object.keys(S5.scenarios)) {
      const step = STEP_OF[key];
      out[key] = solution || (isSolved(step) && !ownDone(step)) ? S5.scenarios[key] : L5.scenarios?.[key];
    }
    return out;
  },
};
const OWN = { 1: L1, 2: L2, 3: L3, 4: L4 };

// ================================================================ helpers
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req, res)); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const int = (v, name = 'id') => { const n = parseInt(v, 10); if (!Number.isFinite(n)) throw bad(`${name} must be a number`); return n; };

function todoInfo(step) {
  const s = STEPS[step];
  if (!s) return { step };
  return { step, title: s.title, file: `${LAB_DIR}/${LABS.find((l) => l.id === s.lab).file}`, fn: s.fn || `scenarios.${s.scenario}` };
}

/** Runs one side and never throws: the UI shows both outcomes. */
async function side(fn) {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    return { ok: false, error: e.message, todo: e instanceof NotImplemented ? todoInfo(e.step) : undefined, statements: e.statements, commands: e.commands, ms: e.ms };
  }
}
const sqlSide = (fn, opts) => side(async () => {
  const { result, ms, statements } = await tracePg(fn, opts);
  const rows = statements.filter((s) => /^\s*(SELECT|WITH)/i.test(s.sql)).reduce((n, s) => n + (s.rows || 0), 0);
  return { result, ms, statements, roundTrips: statements.filter((s) => !/^(BEGIN|COMMIT|ROLLBACK)$/i.test(s.sql)).length, rows };
});
const mongoSide = (fn) => side(async () => {
  const { result, ms, commands } = await traceMongo(fn);
  const docs = commands.filter((c) => ['find', 'aggregate'].includes(c.name)).reduce((n, c) => n + (c.docs || 0), 0);
  return { result, ms, commands, roundTrips: commands.length, docs };
});
/** Same operation on both engines. */
async function both(sqlFn, mongoFn, { transaction = false } = {}) {
  const sql = await sqlSide(sqlFn, { transaction });
  const mongo = await mongoSide(mongoFn);
  return { sql, mongo };
}

// ---------------------------------------------------------------- large data
// Screens that aggregate EVERY customer (dashboard figures, order totals) take
// seconds on a million customers, on both engines. With large data their
// result is cached: served at once, refreshed in the background after a minute.
const LARGE = 100_000;
const isLarge = () => (readState('seed')?.customers || 0) > LARGE;
const aggCache = new Map();
async function cachedAggregate(key, compute) {
  if (!isLarge()) return compute();
  const hit = aggCache.get(key);
  const refresh = () => {
    const entry = aggCache.get(key) || {};
    if (entry.pending) return entry.pending;
    entry.pending = compute()
      .then((value) => { aggCache.set(key, { value, at: new Date() }); return value; })
      .finally(() => { delete entry.pending; });
    aggCache.set(key, entry);
    return entry.pending;
  };
  if (!hit?.value) { await refresh(); return { ...aggCache.get(key).value, cachedAt: aggCache.get(key).at }; }
  if (Date.now() - hit.at > 60_000) refresh().catch(() => {});
  return { ...hit.value, cachedAt: hit.at };
}
function warmAggregates() {
  aggCache.clear();
  if (!isLarge()) return;
  cachedAggregate('dashboard', dashboardFigures).catch(() => {});
  cachedAggregate('orderTotals', orderTotalsBoth).catch(() => {});
}
const dashboardFigures = () => both((db) => sqlRepo.dashboard(db), (db) => mongoRepo.dashboard(db));
const orderTotalsBoth = () => both((db) => sqlRepo.orderTotals(db), (db) => mongoRepo.orderTotals(db));

const seededCustomers = () => (state.firstNewCustomerId ? state.firstNewCustomerId - 1 : config.seedCustomers);
async function maxCustomerId() {
  const { rows } = await getPool().query('SELECT COALESCE(MAX(id),0)::int AS max FROM customers');
  return rows[0].max;
}
async function nextCustomerId() {
  if (!state.nextCustomerId) state.nextCustomerId = (await maxCustomerId()) + 1;
  const id = state.nextCustomerId++;
  saveState();
  return id;
}
function nextInteractionId() {
  const id = state.nextInteractionId || 10_000_000;
  state.nextInteractionId = id + 1;
  saveState();
  return id;
}
const randomCustomerId = () => 1 + Math.floor(Math.random() * Math.max(1, seededCustomers()));

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const pct = (p) => s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
  const avg = s.reduce((x, y) => x + y, 0) / s.length;
  return { n: s.length, avg: +avg.toFixed(3), p50: +pct(50).toFixed(3), p95: +pct(95).toFixed(3), p99: +pct(99).toFixed(3), opsPerSec: Math.round(1000 / avg) };
}

// ================================================================ setup / status
const SAMPLE = { customerId: 4382, phone: null };
async function loadSamples() {
  if (SAMPLE.phone) return;
  try {
    const top = Math.min(4382, seededCustomers());
    const { rows } = await getPool().query(
      `SELECT p.number, a.customer_id FROM phones p JOIN addresses a ON a.id = p.address_id
        WHERE a.customer_id >= $1 ORDER BY a.customer_id, p.id LIMIT 1`, [top]);
    SAMPLE.phone = rows[0]?.number || null;
    SAMPLE.customerId = rows[0]?.customer_id || 1;
  } catch { /* not seeded yet */ }
}

/** Has the attendee written this step themselves? */
function ownDone(id) {
  if (solution) return true;
  const s = STEPS[id];
  if (s.fn) return !isTodoFn(OWN[s.lab][s.fn]);
  const sc = L5.scenarios?.[s.scenario];
  if (!sc) return false;
  let f = TODO;
  try { f = sc.filter(SCENARIO_META[s.scenario].sampleParams()); } catch { /* TODO */ }
  const optsDone = s.scenario === 'longCalls' ? !isTodoValue(sc.indexOptions) : true;
  return !isTodoValue(f) && !isTodoValue(sc.index) && optsDone;
}

// ---- sample data: loaded on first start (AUTO_SEED) or from the Setup panel
const seedJob = { running: false, done: 0, total: 0, error: null, log: [] };
function runSeed(n) {
  if (seedJob.running) return seedJob.promise;
  Object.assign(seedJob, { running: true, done: 0, total: n, error: null, log: [] });
  seedJob.promise = seed({ customers: n, log: (l) => { seedJob.log.push(l); console.log(l); }, progress: (d) => { seedJob.done = d; } })
    .then(() => { SAMPLE.phone = null; warmAggregates(); })
    .catch((e) => { seedJob.error = e.message; })
    .finally(() => { seedJob.running = false; });
  return seedJob.promise;
}

app.get('/api/status', wrap(async () => {
  await loadSamples();
  const out = {
    labMode: config.labMode, labDir: LAB_DIR,
    workspace: {
      attendee: config.attendee,
      mongoDb: config.mongoDb,
      mongoHost: config.mongoUri.replace(/^mongodb(\+srv)?:\/\/([^@]*@)?/, '').split(/[/?]/)[0],
      postgres: config.postgresUrl.replace(/\/\/[^@]*@/, '//').replace(/^postgres(ql)?:\/\//, ''),
    },
    mongo: { ok: false }, postgres: { ok: false },
    seed: { marker: readState('seed', null), running: seedJob.running, done: seedJob.done, total: seedJob.total, error: seedJob.error },
    sample: SAMPLE,
  };
  try {
    const db = await connectMongo();
    await db.command({ ping: 1 });
    out.mongo = { ok: true, customers: await db.collection('customers').estimatedDocumentCount() };
  } catch (e) { out.mongo = { ok: false, error: e.message }; }
  try {
    const { rows } = await getPool().query('SELECT (SELECT COUNT(*)::int FROM customers) AS customers');
    out.postgres = { ok: true, customers: rows[0].customers };
  } catch (e) { out.postgres = /does not exist/.test(e.message) ? { ok: true, customers: 0 } : { ok: false, error: e.message }; }
  out.ready = out.mongo.ok && out.postgres.ok && !!out.seed.marker && !seedJob.running;

  // steps in order: done (your code) / solved (Solve it for me) / next / locked
  const resolve = (t) => t.replace(':samplePhone', encodeURIComponent(SAMPLE.phone || '')).replace(':sample', SAMPLE.customerId);
  let nextFound = false;
  const ids = Object.keys(STEPS);
  out.labs = LABS.map((l) => ({
    ...l,
    file: `${LAB_DIR}/${l.file}`,
    steps: ids.filter((id) => STEPS[id].lab === l.id).map((id) => {
      const s = STEPS[id];
      const own = ownDone(id);
      const solvedForMe = !solution && isSolved(id);
      let state = own ? 'done' : solvedForMe ? 'solved' : nextFound ? 'locked' : 'next';
      if (state === 'next') nextFound = true;
      return {
        id, n: ids.indexOf(id) + 1, title: s.title, fn: s.fn || `scenarios.${s.scenario}`, detail: s.detail,
        try: resolve(s.try), tryLabel: s.tryLabel, own, solved: solvedForMe, done: own || solvedForMe, state,
      };
    }),
  }));
  out.totalSteps = ids.length;
  return out;
}));

// ---- Before / after: the code, and the query each version generates
const RUNNING = { 1: lab1, 2: lab2, 3: lab3, 4: lab4 };
const REFERENCE = { 1: S1, 2: S2, 3: S3, 4: S4 };

/** Records the MongoDB commands a step sends for its sample call (nothing is executed). */
function previewStep(id, which) {
  const s = STEPS[id];
  const p = PREVIEW[id];
  if (s.fn) {
    const f = (which === 'ref' ? REFERENCE : RUNNING)[s.lab][s.fn];
    return recordCommands((db) => f(db, ...p.args(state.appVersion)));
  }
  const sc = (which === 'ref' ? S5.scenarios : lab5.scenarios)[s.scenario];
  return recordCommands(async (db) => {
    let filter = TODO;
    try { filter = sc.filter(p.params); } catch { /* still TODO */ }
    if (isTodoValue(filter)) throw Lab.todo(id);
    let cur = db.collection(p.collection).find(filter);
    if (sc.sort) cur = cur.sort(sc.sort);
    await cur.toArray();
    if (isTodoValue(sc.index) || (s.scenario === 'longCalls' && isTodoValue(sc.indexOptions))) throw Lab.todo(id);
    const opts = isTodoValue(sc.indexOptions) || !sc.indexOptions ? {} : sc.indexOptions;
    await db.collection(p.collection).createIndex(sc.index, { ...opts, name: `lab5_${s.scenario}` });
  });
}
// ---- the same operation on PostgreSQL (run in a transaction that is rolled back)
const SCHEMA_SQL = fs.readFileSync(path.join(__dirname, 'src/sql/schema.sql'), 'utf8');
const ddl = (re) => SCHEMA_SQL.split('\n').filter((l) => re.test(l)).map((l) => l.trim());
const createTable = (name) => (SCHEMA_SQL.match(new RegExp(`CREATE TABLE ${name} \\([\\s\\S]*?\\);`)) || [''])[0];
const JOIN_SQL = 'SELECT * FROM customers c LEFT JOIN customer_preferences pr ON pr.customer_id = c.id LEFT JOIN customer_tags t ON t.customer_id = c.id LEFT JOIN addresses a ON a.customer_id = c.id LEFT JOIN phones p ON p.address_id = a.id LEFT JOIN customer_interests ci ON ci.customer_id = c.id LEFT JOIN orders o ON o.customer_id = c.id LEFT JOIN order_items oi ON oi.order_id = o.id WHERE c.id = $1';
const inTx = (fn) => async (db) => { await db.query('BEGIN'); const r = await fn(db); await db.query('COMMIT'); return r; };
const P = (id) => PREVIEW[id];

const SQL_PREVIEW = {
  '1.1': { source: 'src/sql/customerDal.js · saveCustomer', note: 'One customer object becomes rows in 8 tables, one INSERT per row, inside a transaction.',
    run: inTx((db) => customerDal.saveCustomer(db, P('1.1').args()[0])) },
  '1.2': { source: 'src/sql/customerDal.js · fetchCustomerJoin', note: 'An 8-table LEFT JOIN; the one-to-many joins multiply the rows, and the code rebuilds the object from them.',
    run: (db) => customerDal.fetchCustomerJoin(db, PSAMPLE.CID) },
  '1.3': { source: 'src/sql/customerDal.js · updateProfile', note: 'One UPDATE per table touched: the profile fields in customers, the preferences in customer_preferences.',
    run: (db) => customerDal.updateProfile(db, ...P('1.3').args()) },
  '1.4': { source: 'src/sql/customerDal.js · addAddress', note: 'Find the next position, then INSERT the address (and one row per phone) in a transaction.',
    run: inTx((db) => customerDal.addAddress(db, ...P('1.4').args())) },
  '1.5': { source: 'src/sql/customerDal.js · addPhone', note: 'Look up the address id by city, find the next phone position, then INSERT.',
    run: (db) => customerDal.addPhone(db, ...P('1.5').args()) },
  '1.6': { source: 'src/sql/customerDal.js · removeInterest', note: 'A DELETE from the customer_interests table.',
    run: (db) => customerDal.removeInterest(db, ...P('1.6').args()) },
  '2.1': { source: () => `src/sql/leads/${sqlDalFile()} · saveLead`, note: () => `The relational code of the released version (${state.appVersion}${state.sqlHotfix ? '.1' : ''}) on a schema at version ${'{schema}'}.`,
    run: (db) => sqlDal().saveLead(db, sampleLead(state.appVersion)) },
  '2.2': { source: () => `src/sql/leads/${sqlDalFile()} · fetchLead`, note: 'The SELECT of the released version: its columns, and from v3 its JOIN.',
    run: (db) => sqlDal().fetchLead(db, 1) },
  '2.3': { source: 'one table, one shape', note: 'Every row has every column (NULL where a version did not set it), so there are no shapes to count; the schema version lives in schema_migrations.',
    run: async (db) => { await db.query('SELECT COUNT(*)::int AS leads FROM leads'); return db.query('SELECT version, applied_at FROM schema_migrations ORDER BY version'); } },
  '3.1': { source: 'EXPLAIN ANALYZE of the Customer 360 JOIN', note: 'One index scan per joined table, combined with nested loops.',
    run: (db) => db.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) ${JOIN_SQL}`, [PSAMPLE.CID]), plan: true },
  '3.2': { source: 'src/crm/sqlRepo.js · customerCard', note: 'Three queries: the profile, the first address with its phones, the 3 latest orders with their items.',
    run: (db) => sqlRepo.customerCard(db, PSAMPLE.CID) },
  '4.1': { source: 'src/sql/interactionsDal.js · getTimeline', note: 'A UNION ALL over the 5 type tables (plus 3 child tables), padded with NULLs so the columns line up.',
    run: (db) => interactionsDal.getTimeline(db, PSAMPLE.CID) },
  '4.2': { source: 'src/sql/interactionsDal.js · insertInteraction', note: 'A new interaction type has no table yet: it needs CREATE TABLE, new INSERT code and a new UNION branch.',
    run: inTx((db) => interactionsDal.insertInteraction(db, P('4.2').args()[0])) },
  '4.3': { source: 'src/sql/interactionsDal.js · findLongCalls', note: 'Type-specific attributes live in the table of that type.',
    run: (db) => interactionsDal.findLongCalls(db, 3000) },
  '4.4': { source: 'src/sql/schema.sql', note: 'The table definition is the validation: every column and type is fixed when the table is created, for every row.',
    display: () => [createTable('calls'), createTable('emails')] },
};
for (const [key, m] of Object.entries({
  byInterest: [/customer_interests_interest_idx/], workAddressInCity: [/addresses_city_type_idx/, /addresses_customer_idx/],
  callerId: [/phones_number_idx/, /phones_address_idx/], bigSpendersInCountry: [/addresses_country_idx/, /customers_spend_idx/],
  timeline: [/_customer_ts_idx/], longCalls: [/calls_duration_idx/],
})) {
  const id = STEP_OF[key];
  SQL_PREVIEW[id] = {
    source: 'the equivalent SQL, with the indexes from src/sql/schema.sql', note: 'The relational indexes are already in place, so the time compares like for like.',
    run: (db) => db.query(SCENARIO_META[key].sql, SCENARIO_META[key].sqlParams(PREVIEW[id].params)),
    after: () => m.flatMap((re) => ddl(re)),
  };
}

async function sqlPreview(id) {
  const spec = SQL_PREVIEW[id];
  const val = (x) => (typeof x === 'function' ? x() : x);
  const schema = await sqlSchemaVersion(getPool()).catch(() => '?');
  const out = { source: val(spec.source), note: String(val(spec.note)).replace('{schema}', schema) };
  if (spec.display) return { ...out, statements: spec.display().map((sql) => ({ sql, display: true })), roundTrips: 0 };
  const r = await previewPg(spec.run);
  const statements = r.statements;
  if (spec.plan && r.result) statements[statements.length - 1].plan = r.result.rows.map((x) => x['QUERY PLAN']).join('\n');
  if (spec.after) statements.push(...spec.after().map((sql) => ({ sql, display: true })));
  const real = statements.filter((x) => !x.display);
  return {
    ...out, statements, error: r.error, ms: r.ms,
    roundTrips: real.filter((x) => !/^(BEGIN|COMMIT|ROLLBACK)$/i.test(x.sql)).length,
    rows: real.filter((x) => /^\s*(SELECT|WITH|EXPLAIN)/i.test(x.sql)).reduce((n, x) => n + (x.rows || 0), 0),
  };
}

const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));

app.get('/api/steps/:id/code', wrap(async (req) => {
  const id = req.params.id;
  if (!STEPS[id]) throw bad('unknown step');
  const s = STEPS[id];
  const lab = LABS.find((l) => l.id === s.lab);
  const [mine, ref, sql] = await Promise.all([previewStep(id, 'mine'), previewStep(id, 'ref'), sqlPreview(id).catch((e) => ({ error: e.message, statements: [] }))]);
  const own = ownDone(id);
  const solvedForMe = !solution && isSolved(id) && !own;
  let status;
  if (mine.error instanceof NotImplemented) status = 'todo';
  else if (mine.error) status = 'error';
  else if (solvedForMe) status = 'solved';
  else status = canon(mine.commands) === canon(ref.commands) ? 'same' : 'different';
  return {
    step: id, title: s.title, summary: PREVIEW[id].summary, lab: { id: lab.id, title: lab.title },
    state: own ? 'done' : solvedForMe ? 'solved' : 'open',
    ...stepCode(id, LAB_DIR),
    sql,
    query: {
      call: typeof PREVIEW[id].call === 'function' ? PREVIEW[id].call(state.appVersion) : PREVIEW[id].call,
      status,
      mine: { commands: mine.commands, error: mine.error && !(mine.error instanceof NotImplemented) ? mine.error.message : null },
      ref: { commands: ref.commands },
    },
  };
}));

// "Solve it for me": run the reference solution for this step (your file is not touched)
app.post('/api/steps/:id/solve', wrap(async (req) => {
  if (!STEPS[req.params.id]) throw bad('unknown step');
  setSolved(req.params.id, true);
  return { ok: true, step: req.params.id };
}));

// ---- Reset all labs: progress, solved steps, data, release, indexes, validation
// (+ the lab files when the app runs outside Docker and you ask for it)
function resetCodeFiles() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = path.join(config.stateDir, 'backups', stamp);
  fs.mkdirSync(backup, { recursive: true });
  for (const f of fs.readdirSync(path.join(__dirname, 'src/starter'))) {
    const target = path.join(__dirname, 'src/labs', f);
    if (fs.existsSync(target)) fs.copyFileSync(target, path.join(backup, f));
    // overwrite in place (keeps the file's owner); node --watch then restarts the app
    fs.writeFileSync(target, fs.readFileSync(path.join(__dirname, 'src/starter', f)));
  }
  return backup;
}
app.get('/api/admin/reset', wrap(async () => ({
  canResetCode: !config.inContainer && !solution,
  command: { unix: 'cp src/starter/*.js src/labs/', windows: 'Copy-Item src\\starter\\*.js src\\labs\\' },
})));
app.post('/api/admin/reset', wrap(async (req) => {
  if (seedJob.running) throw bad('The sample data is already loading');
  clearSolved();
  const resetCode = !!req.body?.code && !config.inContainer && !solution;
  const p = runSeed(config.seedCustomers);
  // rewrite the files only after the data is back: it restarts the app under npm start
  if (resetCode) p.then(() => { if (!seedJob.error) resetCodeFiles(); });
  return { ok: true, started: true, code: resetCode };
}));

app.post('/api/admin/seed', wrap(async (req) => {
  if (seedJob.running) throw bad('The sample data is already loading');
  const n = Math.min(2_000_000, Math.max(1000, parseInt(req.body?.customers || config.seedCustomers, 10)));
  const p = runSeed(n);
  if (req.query.wait) { await p; if (seedJob.error) throw new Error(seedJob.error); return { ok: true, log: seedJob.log }; }
  return { ok: true, started: true, total: n };
}));

// Source files shown in the UI
const SOURCES = {
  'sql-customer': 'src/sql/customerDal.js',
  'sql-interactions': 'src/sql/interactionsDal.js',
  'sql-schema': 'src/sql/schema.sql',
};
app.get('/api/source/:key', wrap(async (req) => {
  const file = SOURCES[req.params.key] || (/^lab[1-5]$/.test(req.params.key) ? `${LAB_DIR}/${LABS[req.params.key[3] - 1].file}` : null);
  if (!file) throw bad('unknown source');
  const text = fs.readFileSync(path.join(__dirname, file), 'utf8');
  return { file, text, lines: text.split('\n').length };
}));

// ================================================================ CRM: reference data
app.get('/api/crm/meta', wrap(async () => ({
  cities: CITIES.map((c) => ({ city: c.city, country: c.country })),
  countries: [...new Set(CITIES.map((c) => c.country))].sort(),
  interests: INTERESTS,
  segments: ['SMB', 'Mid-Market', 'Enterprise'],
  tiers: ['Bronze', 'Silver', 'Gold', 'Platinum'],
  tags: CUSTOMER_TAGS,
  accountManagers: ACCOUNT_MANAGERS,
  preferenceOptions: PREFERENCE_OPTIONS,
  interactionTypes: [...INTERACTION_TYPES, 'whatsapp'],
})));

// ================================================================ CRM: dashboard
app.get('/api/crm/dashboard', wrap(async () => {
  const figures = await cachedAggregate('dashboard', dashboardFigures);
  if (!figures.cachedAt) return figures;
  // the figures come from the cache; the recent activity is always live
  const feed = await both((db) => sqlRepo.activityFeed(db, { limit: 8 }), (db) => mongoRepo.activityFeed(db, { limit: 8 }));
  const side = (f, live) => (f.ok && live.ok ? { ...live, result: { ...f.result, recent: live.result } } : f);
  return { sql: side(figures.sql, feed.sql), mongo: side(figures.mongo, feed.mongo), cachedAt: figures.cachedAt };
}));

// ================================================================ CRM: customers
function listFilters(q) {
  return {
    q: q.q || '', segment: q.segment || '', interest: q.interest || '', city: q.city || '', type: q.type || '',
    country: q.country || '', minSpend: q.minSpend ? Number(q.minSpend) : 0, phone: (q.phone || '').replace(/[\s-]/g, ''),
    sort: q.sort || 'spend', page: Math.max(0, parseInt(q.page || '0', 10)), size: 25,
  };
}
app.get('/api/crm/customers', wrap(async (req) => {
  const f = listFilters(req.query);
  return both((db) => sqlRepo.listCustomers(db, f), (db) => mongoRepo.listCustomers(db, f, lab5));
}));

app.get('/api/crm/sample-customer', wrap(async () => {
  const c = makeCustomer(0, rng(Date.now() % 100000));
  delete c._id;
  c.orders = [];
  return { customer: c };
}));

app.post('/api/crm/customers', wrap(async (req) => {
  const body = reviveDates(req.body.customer || {});
  if (!body.firstName || !body.lastName || !body.email) throw bad('First name, last name and email are required');
  const id = await nextCustomerId();
  const spend = Number(body.annualSpend) || 0;
  const prefs = body.preferences || {};
  const customer = {
    _id: id,
    firstName: body.firstName, lastName: body.lastName, email: body.email, company: body.company || null,
    segment: body.segment || 'SMB',
    status: body.status || 'active',
    customerType: body.customerType || 'Individual',
    loyaltyTier: loyaltyTier(spend),
    loyaltyPoints: 0,
    gender: body.gender || 'Not specified',
    occupation: body.occupation || null,
    accountManager: body.accountManager || ACCOUNT_MANAGERS[id % ACCOUNT_MANAGERS.length],
    tags: (body.tags || []).filter((t) => CUSTOMER_TAGS.includes(t)),
    dob: body.dob || null, annualSpend: spend,
    createdAt: new Date(),
    preferences: {
      language: prefs.language || 'English', contactChannel: prefs.contactChannel || 'Email',
      marketingConsent: !!prefs.marketingConsent, smsConsent: !!prefs.smsConsent,
      favoriteCategory: prefs.favoriteCategory || 'Licences', notification: prefs.notification || 'Instant',
    },
    addresses: (body.addresses || []).map((a) => ({ type: a.type, street: a.street, city: a.city, country: a.country, phones: a.phones || [] })),
    interests: body.interests || [],
    orders: (body.orders || []).map((o, i) => ({ ...o, orderId: id * 100 + i + 1 })),
  };
  const r = await both((db) => customerDal.saveCustomer(db, customer), (db) => lab1.saveCustomer(db, structuredClone(customer)), { transaction: true });
  return { id, customer, ...r };
}));

app.get('/api/crm/customers/:id', wrap(async (req) => {
  const id = int(req.params.id);
  const r = await both(async (db) => (await customerDal.fetchCustomerJoin(db, id)).customer, (db) => lab1.findCustomerById(db, id));
  if (r.mongo.ok && r.mongo.result) r.mongo.bytes = BSON.calculateObjectSize(r.mongo.result);
  return r;
}));

app.get('/api/crm/customers/:id/card', wrap(async (req) => {
  const id = int(req.params.id);
  const r = await both((db) => sqlRepo.customerCard(db, id), (db) => lab3.findCustomerCard(db, id));
  if (r.mongo.ok && r.mongo.result) r.mongo.bytes = BSON.calculateObjectSize(r.mongo.result);
  return r;
}));

app.get('/api/crm/customers/:id/timeline', wrap(async (req) => {
  const id = int(req.params.id);
  const r = await both(async (db) => (await interactionsDal.getTimeline(db, id)), (db) => lab4.getTimeline(db, id));
  if (r.sql.ok) {
    let cells = 0, nulls = 0;
    for (const row of r.sql.result) for (const v of Object.values(row)) { cells++; if (v === null) nulls++; }
    r.sql.nullCells = nulls; r.sql.cells = cells;
    r.sql.result = r.sql.result.map(sqlRepo.timelineRow);
  }
  return r;
}));

const PROFILE_FIELDS = ['firstName', 'lastName', 'email', 'company', 'segment', 'annualSpend', 'status', 'customerType', 'occupation', 'accountManager', 'loyaltyTier'];
const PREFERENCE_FIELDS = { language: 'text', contactChannel: 'text', marketingConsent: 'bool', smsConsent: 'bool', favoriteCategory: 'text', notification: 'text' };
app.patch('/api/crm/customers/:id', wrap(async (req) => {
  const id = int(req.params.id);
  const changes = {};
  for (const k of PROFILE_FIELDS) if (k in (req.body || {})) changes[k] = k === 'annualSpend' ? Number(req.body[k]) : req.body[k];
  // preferences are a sub-document: send dotted paths, e.g. { 'preferences.smsConsent': true }
  for (const [k, type] of Object.entries(PREFERENCE_FIELDS)) {
    const key = `preferences.${k}`;
    if (key in (req.body || {})) changes[key] = type === 'bool' ? !!req.body[key] : String(req.body[key]);
  }
  if ('annualSpend' in changes) changes.loyaltyTier = loyaltyTier(changes.annualSpend);
  if (!Object.keys(changes).length) throw bad('Nothing to change');
  return both((db) => customerDal.updateProfile(db, id, changes), (db) => lab1.updateProfile(db, id, changes));
}));

app.post('/api/crm/customers/:id/addresses', wrap(async (req) => {
  const id = int(req.params.id);
  const a = req.body || {};
  if (!a.city || !a.country) throw bad('City and country are required');
  const address = { type: a.type || 'work', street: a.street || '', city: a.city, country: a.country, phones: a.phone ? [{ type: 'mobile', number: a.phone }] : [] };
  return both((db) => customerDal.addAddress(db, id, address), (db) => lab1.addAddress(db, id, structuredClone(address)), { transaction: true });
}));

app.post('/api/crm/customers/:id/phones', wrap(async (req) => {
  const id = int(req.params.id);
  const { city, type = 'mobile', number } = req.body || {};
  if (!city || !number) throw bad('City and number are required');
  return both((db) => customerDal.addPhone(db, id, city, { type, number }), (db) => lab1.addPhone(db, id, city, { type, number }));
}));

app.post('/api/crm/customers/:id/interests', wrap(async (req) => {
  const id = int(req.params.id);
  const interest = String(req.body?.interest || '').trim().toLowerCase();
  if (!interest) throw bad('Interest is required');
  return both((db) => customerDal.addInterest(db, id, interest), (db) => mongoRepo.addInterest(db, id, interest));
}));

app.delete('/api/crm/customers/:id/interests/:interest', wrap(async (req) => {
  const id = int(req.params.id);
  return both((db) => customerDal.removeInterest(db, id, req.params.interest), (db) => lab1.removeInterest(db, id, req.params.interest));
}));

app.delete('/api/crm/customers/:id', wrap(async (req) => {
  const id = int(req.params.id);
  return both((db) => customerDal.deleteCustomer(db, id), (db) => mongoRepo.deleteCustomer(db, id), { transaction: true });
}));

// Interactions
const csv = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
function interactionFromForm(customerId, b) {
  const base = { _id: nextInteractionId(), customerId, type: b.type, ts: new Date() };
  switch (b.type) {
    case 'call': return { ...base, agent: b.agent || 'you', direction: b.direction || 'outbound', durationSec: Number(b.durationSec) || 0, outcome: b.outcome || 'resolved' };
    case 'email': return { ...base, campaign: b.campaign || null, subject: b.subject || '(no subject)', opened: false, clicks: 0 };
    case 'meeting': return { ...base, agent: b.agent || 'you', location: b.location || 'Zoom', agenda: b.agenda || '', attendees: csv(b.attendees) };
    case 'ticket': return { ...base, priority: b.priority || 'medium', status: b.status || 'open', slaHours: Number(b.slaHours) || 24, tags: csv(b.tags) };
    case 'webVisit': return { ...base, device: b.device || 'desktop', referrer: b.referrer || 'direct', pages: csv(b.pages), sessionSec: Number(b.sessionSec) || 60 };
    case 'whatsapp': return { ...base, direction: b.direction || 'inbound', message: b.message || '', mediaType: 'text', read: false };
    default: throw bad('Unknown interaction type');
  }
}
app.post('/api/crm/customers/:id/interactions', wrap(async (req) => {
  const id = int(req.params.id);
  const doc = interactionFromForm(id, req.body || {});
  const r = await both(async (db) => { await interactionsDal.insertInteraction(db, doc); return doc._id; }, (db) => lab4.insertInteraction(db, structuredClone(doc)), { transaction: true });
  return { doc, ...r };
}));

app.get('/api/crm/activity', wrap(async (req) => {
  const type = req.query.type || '';
  if (req.query.long) {
    const minSec = int(req.query.minSec || '3000', 'minSec');
    return both((db) => sqlRepo.longCalls(db, minSec), (db) => lab4.findLongCalls(db, minSec));
  }
  const status = req.query.status || '';
  return both((db) => sqlRepo.activityFeed(db, { type, status }), (db) => mongoRepo.activityFeed(db, { type, status }));
}));

app.get('/api/crm/orders', wrap(async (req) => {
  const status = req.query.status || '';
  const r = await both((db) => sqlRepo.listOrders(db, { status }), (db) => mongoRepo.listOrders(db, { status }));
  const totals = await cachedAggregate('orderTotals', orderTotalsBoth);
  for (const k of ['sql', 'mongo']) if (r[k].ok) r[k].result.byStatus = totals[k].ok ? totals[k].result : [];
  return { ...r, cachedAt: totals.cachedAt };
}));

// ================================================================ CRM: leads (Lab 2)
async function releaseState() {
  const pg = getPool();
  const schemaVersion = await sqlSchemaVersion(pg);
  const migrations = (await pg.query('SELECT version, applied_at, duration_ms FROM schema_migrations ORDER BY version').catch(() => ({ rows: [] }))).rows;
  const shapes = await mongoSide((db) => lab2.countLeadsBySchemaVersion(db));
  return { appVersion: state.appVersion, sqlHotfix: state.sqlHotfix, sqlSchemaVersion: schemaVersion, sqlDalFile: sqlDalFile(), migrations, shapes };
}
app.get('/api/crm/leads', wrap(async () => {
  const r = await both((db) => sqlRepo.listLeads(db), (db) => mongoRepo.listLeads(db));
  return { ...r, release: await releaseState() };
}));
app.get('/api/crm/leads/:id', wrap(async (req) => {
  const id = int(req.params.id);
  const dal = sqlDal();
  return { ...(await both((db) => dal.fetchLead(db, id), (db) => lab2.findLeadById(db, id))), sqlDalFile: sqlDalFile() };
}));
app.get('/api/crm/sample-lead', wrap(async () => {
  const l = makeLead(0, state.appVersion, rng(Date.now() % 100000));
  delete l._id;
  return { lead: l };
}));
app.post('/api/crm/leads', wrap(async (req) => {
  const b = reviveDates(req.body?.lead || {});
  if (!b.name) throw bad('Name is required');
  const v = state.appVersion;
  const lead = { _id: state.nextLeadId++, name: b.name, company: b.company || null };
  if (v >= 2) { lead.title = b.title || null; lead.contactDate = b.contactDate ? new Date(b.contactDate) : new Date(); }
  if (v >= 3) lead.phones = (b.phones || []).filter((p) => p.number);
  if (v >= 2) lead.schemaVersion = v;
  saveState();
  const dal = sqlDal();
  return { lead, sqlDalFile: sqlDalFile(), ...(await both((db) => dal.saveLead(db, lead), (db) => lab2.saveLead(db, structuredClone(lead)))) };
}));

app.post('/api/release/deploy', wrap(async (req) => {
  const v = int(req.body?.version, 'version');
  if (![1, 2, 3].includes(v)) throw bad('version must be 1, 2 or 3');
  state.appVersion = v;
  if (v < 3) state.sqlHotfix = false;
  saveState();
  return releaseState();
}));
app.post('/api/release/migrate', wrap(async () => {
  const current = await sqlSchemaVersion(getPool());
  const next = current + 1;
  if (!SQL_VERSIONS[next]) throw bad(`The schema is already at the latest version (v${current})`);
  const sql = await sqlSide(async (db) => {
    const t0 = performance.now();
    for (const ddl of SQL_VERSIONS[next].migration) await db.query(ddl);
    await db.query('INSERT INTO schema_migrations (version, duration_ms) VALUES ($1, $2)', [next, (performance.now() - t0).toFixed(2)]);
    return { migratedTo: next };
  }, { transaction: true });
  return { sql, release: await releaseState() };
}));
app.post('/api/release/hotfix', wrap(async () => {
  if (state.appVersion !== 3) throw bad('The hotfix applies to version 3');
  state.sqlHotfix = true;
  saveState();
  return releaseState();
}));
app.post('/api/release/reset', wrap(async () => {
  const pg = await getPool().connect();
  try { await resetLeads(pg, await connectMongo()); } finally { pg.release(); }
  return releaseState();
}));

function diffLines(a, b) {
  const A = a.split('\n'), B = b.split('\n');
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const rows = [];
  let i = 0, j = 0, added = 0, removed = 0;
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { rows.push([' ', B[j]]); i++; j++; }
    else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) { rows.push(['-', A[i]]); i++; removed++; }
    else { rows.push(['+', B[j]]); j++; added++; }
  }
  return { rows, added, removed };
}
app.get('/api/release/diff', wrap(async () => {
  const to = sqlDalFile();
  const read = (f) => fs.readFileSync(path.join(__dirname, 'src/sql/leads', f), 'utf8');
  const effective = (f) => (f === 'v3_1.js' ? read('v3_1.js').replace("export { saveLead } from './v3.js';", read('v3.js').match(/export async function saveLead[\s\S]*?\n}\n/)[0]) : read(f));
  const d = diffLines(read('v1.js'), effective(to));
  const mongoText = fs.readFileSync(path.join(__dirname, LAB_DIR, 'lab2-iteration.js'), 'utf8');
  return { from: 'v1.js', to, ...d, mongo: { file: `${LAB_DIR}/lab2-iteration.js`, text: mongoText } };
}));

// ================================================================ database tools
app.get('/api/db/explain/:id', wrap(async (req) => {
  const id = int(req.params.id);
  const sql = await sqlSide(async (db) => {
    const joinSql = 'SELECT * FROM customers c LEFT JOIN customer_preferences pr ON pr.customer_id = c.id LEFT JOIN customer_tags t ON t.customer_id = c.id LEFT JOIN addresses a ON a.customer_id = c.id LEFT JOIN phones p ON p.address_id = a.id LEFT JOIN customer_interests ci ON ci.customer_id = c.id LEFT JOIN orders o ON o.customer_id = c.id LEFT JOIN order_items oi ON oi.order_id = o.id WHERE c.id = $1';
    const { rows } = await db.query(`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF, SUMMARY ON) ${joinSql}`, [id]);
    return rows.map((r) => r['QUERY PLAN']).join('\n');
  });
  const mongo = await mongoSide((db) => lab3.explainFindCustomer(db, id));
  if (mongo.ok) mongo.summary = summarizeExplain(mongo.result);
  return { sql, mongo };
}));

app.get('/api/db/random-customer', wrap(async () => ({ id: randomCustomerId() })));

let benchmarking = false;
app.post('/api/db/benchmark', wrap(async (req) => {
  if (benchmarking) throw bad('A benchmark is already running');
  if (isTodoFn(lab1.findCustomerById)) return { todo: todoInfo('1.2') };
  benchmarking = true;
  try {
    const n = Math.min(2000, Math.max(50, parseInt(req.body?.n || 500, 10)));
    const ids = Array.from({ length: n }, randomCustomerId);
    const client = await getPool().connect();
    const plain = { query: (t, p) => client.query(t, p) };
    const db = await connectMongo();
    const run = async (fn) => {
      for (const id of ids.slice(0, 20)) await fn(id);
      const samples = [];
      for (const id of ids) { const t = performance.now(); await fn(id); samples.push(performance.now() - t); }
      return stats(samples);
    };
    try {
      return {
        n,
        sqlJoin: await run((id) => customerDal.fetchCustomerJoin(plain, id)),
        sqlMulti: await run((id) => customerDal.fetchCustomerMulti(plain, id)),
        mongo: await run((id) => lab1.findCustomerById(db, id)),
      };
    } finally { client.release(); }
  } finally { benchmarking = false; }
}));

app.get('/api/db/shapes', wrap(async () => {
  const db = await connectMongo();
  // On large data, read a random sample of 50,000 interactions and scale the counts.
  const total = await db.collection('interactions').estimatedDocumentCount();
  const sampled = total > 200_000;
  const shapes = await db.collection('interactions').aggregate([
    ...(sampled ? [{ $sample: { size: 50_000 } }] : []),
    { $project: { type: 1, keys: { $map: { input: { $objectToArray: '$$ROOT' }, in: '$$this.k' } } } },
    { $group: { _id: '$type', count: { $sum: 1 }, fields: { $addToSet: '$keys' } } },
    { $project: { count: 1, fields: { $reduce: { input: '$fields', initialValue: [], in: { $setUnion: ['$$value', '$$this'] } } } } },
    { $sort: { count: -1 } },
  ]).toArray();
  const { rows } = await getPool().query(`
    SELECT table_name, COUNT(*)::int AS columns FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name IN ('calls','emails','meetings','meeting_attendees','tickets','ticket_tags','web_visits','web_visit_pages')
     GROUP BY table_name ORDER BY table_name`);
  const info = await db.listCollections({ name: 'interactions' }).toArray();
  if (sampled) for (const x of shapes) x.count = Math.round((x.count / 50_000) * total);
  return { mongo: shapes, sqlTables: rows, validator: info[0]?.options?.validator || null, sampled };
}));
app.post('/api/db/validator', wrap(async () => {
  const mongo = await mongoSide((db) => lab4.applyInteractionValidator(db));
  const info = await (await connectMongo()).listCollections({ name: 'interactions' }).toArray();
  return { mongo, validator: info[0]?.options?.validator || null };
}));
app.delete('/api/db/validator', wrap(async () => {
  await (await connectMongo()).command({ collMod: 'interactions', validator: {}, validationLevel: 'off' });
  return { ok: true };
}));
app.post('/api/db/broken-interaction', wrap(async () => {
  // no "ts", and customerId as a string
  const doc = { _id: nextInteractionId(), customerId: String(SAMPLE.customerId), type: 'call', durationSec: 'about ten minutes' };
  return { doc, ...(await both(async (db) => { await interactionsDal.insertInteraction(db, doc); return doc._id; }, (db) => lab4.insertInteraction(db, structuredClone(doc)), { transaction: true })) };
}));

// ---- Lab 5 index scenarios
const SCENARIO_META = {
  byInterest: { collection: 'customers', question: 'Customers interested in football', sampleParams: () => ({ interest: 'football' }),
    sql: 'SELECT c.id, c.first_name, c.last_name FROM customers c JOIN customer_interests i ON i.customer_id = c.id WHERE i.interest = $1', sqlParams: (p) => [p.interest] },
  workAddressInCity: { collection: 'customers', question: 'Customers with a work address in Dubai', sampleParams: () => ({ city: 'Dubai', type: 'work' }),
    sql: 'SELECT DISTINCT c.id, c.first_name, c.last_name FROM customers c JOIN addresses a ON a.customer_id = c.id WHERE a.city = $1 AND a.type = $2', sqlParams: (p) => [p.city, p.type] },
  callerId: { collection: 'customers', question: 'Caller ID: find the customer who owns this phone number', sampleParams: () => ({ number: SAMPLE.phone || '+971501234567' }),
    sql: 'SELECT c.id, c.first_name, c.last_name FROM phones p JOIN addresses a ON a.id = p.address_id JOIN customers c ON c.id = a.customer_id WHERE p.number = $1', sqlParams: (p) => [p.number] },
  bigSpendersInCountry: { collection: 'customers', question: 'Customers with an address in the UAE spending more than 40,000, biggest first', sampleParams: () => ({ country: 'United Arab Emirates', minSpend: 40000 }),
    sql: 'SELECT DISTINCT c.id, c.first_name, c.last_name, c.annual_spend FROM customers c JOIN addresses a ON a.customer_id = c.id WHERE a.country = $1 AND c.annual_spend > $2 ORDER BY c.annual_spend DESC', sqlParams: (p) => [p.country, p.minSpend] },
  timeline: { collection: 'interactions', question: 'All interactions of one customer, newest first', sampleParams: () => ({ customerId: SAMPLE.customerId }),
    sql: interactionsDal.TIMELINE_SQL.trim(), sqlParams: (p) => [p.customerId] },
  longCalls: { collection: 'interactions', question: 'Calls longer than 3,000 seconds, longest first', sampleParams: () => ({ minSec: 3000 }),
    sql: 'SELECT id, customer_id, duration_sec FROM calls WHERE duration_sec >= $1 ORDER BY duration_sec DESC', sqlParams: (p) => [p.minSec] },
};

function resolveScenario(key) {
  const meta = SCENARIO_META[key];
  const sc = lab5.scenarios?.[key];
  if (!meta || !sc) throw bad('unknown scenario');
  const params = meta.sampleParams();
  let filter = TODO;
  try { filter = sc.filter(params); } catch { /* TODO */ }
  return { meta, sc, params, filter };
}

app.get('/api/db/indexes', wrap(async () => {
  await loadSamples();
  const db = await connectMongo();
  const idx = {
    customers: await db.collection('customers').indexes().catch(() => []),
    interactions: await db.collection('interactions').indexes().catch(() => []),
  };
  return Object.entries(SCENARIO_META).map(([key, m]) => {
    const { sc, params, filter } = resolveScenario(key);
    const step = STEP_OF[key];
    return {
      key, step, title: STEPS[step].title, question: m.question, collection: m.collection, params,
      filter: isTodoValue(filter) ? null : filter, sort: sc.sort || null,
      index: isTodoValue(sc.index) ? null : sc.index,
      indexOptions: isTodoValue(sc.indexOptions) ? null : sc.indexOptions || null,
      indexExists: idx[m.collection].some((i) => i.name === `lab5_${key}`),
      sql: m.sql, done: ownDone(step) || isSolved(step),
    };
  });
}));

app.post('/api/db/indexes/:key/run', wrap(async (req) => {
  await loadSamples();
  const { meta, sc, params, filter } = resolveScenario(req.params.key);
  const step = STEP_OF[req.params.key];
  const mongo = isTodoValue(filter)
    ? { ok: false, error: 'The filter is still TODO', todo: { ...todoInfo(step), fn: `scenarios.${req.params.key}.filter` } }
    : await mongoSide(async (db) => {
      const cursor = () => { const c = db.collection(meta.collection).find(filter); return sc.sort ? c.sort(sc.sort) : c; };
      return { summary: summarizeExplain(await cursor().explain('executionStats')) };
    });
  const sql = await sqlSide(async (db) => ({ rowCount: (await db.query(meta.sql, meta.sqlParams(params))).rows.length }));
  return { params, mongo, sql };
}));
app.post('/api/db/indexes/:key', wrap(async (req) => {
  const { meta, sc } = resolveScenario(req.params.key);
  const step = STEP_OF[req.params.key];
  if (isTodoValue(sc.index)) return { mongo: { ok: false, error: 'The index is still TODO', todo: { ...todoInfo(step), fn: `scenarios.${req.params.key}.index` } } };
  const opts = isTodoValue(sc.indexOptions) ? {} : sc.indexOptions || {};
  return { mongo: await mongoSide((db) => db.collection(meta.collection).createIndex(sc.index, { ...opts, name: `lab5_${req.params.key}` })) };
}));
app.delete('/api/db/indexes/:key', wrap(async (req) => {
  const { meta } = resolveScenario(req.params.key);
  return { mongo: await mongoSide((db) => db.collection(meta.collection).dropIndex(`lab5_${req.params.key}`)) };
}));

// Unknown API routes -> JSON 404; everything else -> the single-page app
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

app.listen(config.port, async () => {
  console.log(`\n  Atlas CRM  →  http://localhost:${config.port}`);
  console.log(`  Mode: ${solution ? 'SOLUTION (src/solutions)' : 'LAB (your code in src/labs)'}   MongoDB database: ${config.mongoDb}\n`);
  // databases may still be starting: retry for a while
  for (let attempt = 1; attempt <= 20; attempt++) {
    try {
      await connectMongo();
      await getPool().query('SELECT 1');
      console.log('  ✓ MongoDB and PostgreSQL connected');
      break;
    } catch (e) {
      if (attempt === 20) { console.log('  ✗ Databases not reachable:', e.message); return; }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  const marker = readState('seed', null);
  const counts = await Promise.all([
    (await connectMongo()).collection('customers').estimatedDocumentCount().catch(() => 0),
    getPool().query('SELECT COUNT(*)::int AS n FROM customers').then((r) => r.rows[0].n).catch(() => 0),
  ]);
  const outdated = marker && marker.model !== DATA_MODEL;
  const resized = marker && !outdated && marker.customers !== config.seedCustomers;
  const missing = !marker || marker.mongoDb !== config.mongoDb || counts.includes(0) || outdated || resized;
  if (config.autoSeed && missing) {
    if (outdated) console.log('  The loaded sample data is from an older version of the app: reloading it.');
    if (resized) console.log(`  SEED_CUSTOMERS changed (${marker.customers.toLocaleString()} → ${config.seedCustomers.toLocaleString()}): reloading the sample data.`);
    if (config.seedCustomers > LARGE) console.log('  A large load: expect a few minutes per million customers.');
    console.log(`  Loading the sample data (${config.seedCustomers.toLocaleString()} customers) …`);
    await runSeed(config.seedCustomers);
    console.log(seedJob.error ? `  ✗ Sample data: ${seedJob.error}` : '  ✓ Sample data loaded');
  } else {
    // a restart after every saved lab file: wait before running the big totals
    setTimeout(warmAggregates, 20_000).unref();
  }
});
