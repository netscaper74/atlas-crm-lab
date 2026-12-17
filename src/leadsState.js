// Lab 2 state: which application version is "deployed", which schema
// version the relational database is at, and the reset routine.
import * as v1 from './sql/leads/v1.js';
import * as v2 from './sql/leads/v2.js';
import * as v3 from './sql/leads/v3.js';
import * as v3_1 from './sql/leads/v3_1.js';
import { makeLead, rng } from './data/generator.js';
import { bulkInsert } from './db/postgres.js';
import { readState, writeState } from './state.js';

export const SQL_VERSIONS = { 1: v1, 2: v2, 3: v3 };
export const SQL_FILES = { 1: 'v1.js', 2: 'v2.js', 3: 'v3.js', '3.1': 'v3_1.js' };

export const state = {
  appVersion: 1,
  sqlHotfix: false, // v3.1 deployed?
  nextLeadId: 100001,
  nextCustomerId: null,
  firstNewCustomerId: null,
  nextInteractionId: null,
};
// Persisted so it survives the restarts of `npm start` / `docker compose watch`
Object.assign(state, readState('app', {}));

export function saveState() {
  writeState('app', state);
}

export function sqlDal() {
  if (state.appVersion === 3 && state.sqlHotfix) return v3_1;
  return SQL_VERSIONS[state.appVersion];
}
export function sqlDalFile() {
  return state.appVersion === 3 && state.sqlHotfix ? SQL_FILES['3.1'] : SQL_FILES[state.appVersion];
}

export async function sqlSchemaVersion(pgClient) {
  const { rows } = await pgClient.query(`SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations`).catch(() => ({ rows: [{ v: 0 }] }));
  return Number(rows[0].v);
}

export const SEED_LEADS = 5000;

/** Back to day one: v1 app, v1 tables, 5000 v1 leads in both databases. */
export async function resetLeads(pgClient, mongoDb) {
  await pgClient.query('DROP TABLE IF EXISTS lead_phones, leads, schema_migrations CASCADE');
  await pgClient.query('CREATE TABLE schema_migrations (version INT PRIMARY KEY, applied_at TIMESTAMPTZ DEFAULT now(), duration_ms NUMERIC)');
  for (const ddl of v1.migration) await pgClient.query(ddl);
  await pgClient.query('INSERT INTO schema_migrations (version, duration_ms) VALUES (1, 0)');

  const r = rng(2024);
  const leads = [];
  for (let i = 1; i <= SEED_LEADS; i++) leads.push(makeLead(i, 1, r));
  await bulkInsert(pgClient, 'leads', ['id', 'name', 'company'], leads.map((l) => [l._id, l.name, l.company]));

  await mongoDb.collection('leads').drop().catch(() => {});
  await mongoDb.collection('leads').insertMany(leads);

  state.appVersion = 1;
  state.sqlHotfix = false;
  state.nextLeadId = 100001;
  saveState();
}
