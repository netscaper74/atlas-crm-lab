import { AsyncLocalStorage } from 'node:async_hooks';
import { MongoClient } from 'mongodb';
import { config } from '../config.js';

// Commands we never show in the UI (driver housekeeping).
const IGNORED = new Set(['hello', 'isMaster', 'ping', 'endSessions', 'buildInfo', 'saslStart', 'saslContinue', 'getMore', 'killCursors']);

let client;
let db;
// Each traced call gets its own list, so requests that run at the same time
// (the profile page loads the customer and its timeline in parallel) never
// share or clear each other's commands.
const tracing = new AsyncLocalStorage();

export async function connectMongo() {
  if (db) return db;
  client = new MongoClient(config.mongoUri, { monitorCommands: true, serverSelectionTimeoutMS: 5000 });
  client.on('commandStarted', (e) => {
    const capture = tracing.getStore();
    if (!capture || IGNORED.has(e.commandName)) return;
    capture.push({ requestId: e.requestId, name: e.commandName, command: summarize(e.command, e.commandName), started: performance.now() });
  });
  client.on('commandSucceeded', (e) => {
    const c = tracing.getStore()?.find((x) => x.requestId === e.requestId);
    if (c) {
      c.ms = +e.duration.toFixed(2);
      const r = e.reply || {};
      c.docs = r.cursor?.firstBatch?.length ?? (typeof r.n === 'number' ? r.n : undefined);
    }
  });
  client.on('commandFailed', (e) => {
    const c = tracing.getStore()?.find((x) => x.requestId === e.requestId);
    if (c) { c.ms = +e.duration.toFixed(2); c.error = e.failure?.message; }
  });
  try {
    await client.connect();
  } catch (e) {
    await client.close().catch(() => {});
    client = undefined;
    throw e;
  }
  db = client.db(config.mongoDb);
  return db;
}

export function getDb() {
  if (!db) throw new Error('MongoDB is not connected');
  return db;
}

export async function closeMongo() {
  await client?.close();
  db = undefined;
}

/**
 * Runs fn(db) and returns { result, ms, commands } where commands are the
 * wire-protocol commands the driver actually sent to the server.
 */
export async function traceMongo(fn) {
  const d = await connectMongo();
  const capture = [];
  const t0 = performance.now();
  try {
    const result = await tracing.run(capture, () => fn(d));
    return { result, ms: +(performance.now() - t0).toFixed(2), commands: tidy(capture) };
  } catch (err) {
    err.commands = tidy(capture);
    err.ms = +(performance.now() - t0).toFixed(2);
    throw err;
  }
}

function tidy(list) {
  return list.map(({ name, command, ms, error, docs }) => ({ name, command, ms, error, docs }));
}

// Turns a raw command document into something readable, dropping driver
// fields ($db, lsid, $clusterTime ...) and truncating big payloads.
function summarize(cmd, name) {
  const skip = new Set(['$db', 'lsid', '$clusterTime', 'txnNumber', 'autocommit', 'startTransaction', '$readPreference', 'apiVersion', 'ordered']);
  const out = {};
  for (const [k, v] of Object.entries(cmd)) {
    if (skip.has(k)) continue;
    if (Array.isArray(v) && v.length > 3 && (k === 'documents' || k === 'updates' || k === 'deletes')) {
      out[k] = [...v.slice(0, 2), `… ${v.length - 2} more`];
    } else out[k] = v;
  }
  return truncate(out, name);
}

function truncate(obj) {
  const s = JSON.stringify(obj);
  if (s.length <= 4000) return obj;
  return JSON.parse(JSON.stringify(obj, (k, v) => (Array.isArray(v) && v.length > 3 ? [...v.slice(0, 3), `… ${v.length - 3} more`] : v)));
}
