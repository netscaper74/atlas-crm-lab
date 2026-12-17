import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import pg from 'pg';
import { from as copyFrom } from 'pg-copy-streams';
import { config } from '../config.js';

// Return NUMERIC / BIGINT as JS numbers (fine for this lab's value ranges).
pg.types.setTypeParser(1700, (v) => (v === null ? null : parseFloat(v)));
pg.types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));
// DATE -> midnight UTC (avoids server-timezone surprises)
pg.types.setTypeParser(1082, (v) => (v === null ? null : new Date(`${v}T00:00:00Z`)));

let pool;

export function getPool() {
  if (!pool) pool = new pg.Pool({ connectionString: config.postgresUrl, max: 10 });
  return pool;
}

export async function closePostgres() {
  await pool?.end();
  pool = undefined;
}

/**
 * Wraps a pg client so every statement is recorded:
 * { sql, params, rows, ms }. Used to show attendees exactly what the
 * relational data-access code sends to the database.
 */
export function tracked(client, log) {
  return {
    async query(text, params = []) {
      const t0 = performance.now();
      try {
        const res = await client.query(text, params);
        log.push({ sql: compact(text), params: shortParams(params), rows: res.rowCount ?? res.rows?.length ?? 0, ms: +(performance.now() - t0).toFixed(2) });
        return res;
      } catch (err) {
        log.push({ sql: compact(text), params: shortParams(params), error: err.message, ms: +(performance.now() - t0).toFixed(2) });
        throw err;
      }
    },
  };
}

/** Runs fn(db) with a tracked client; returns { result, ms, statements }. */
export async function tracePg(fn, { transaction = false } = {}) {
  const client = await getPool().connect();
  const log = [];
  const db = tracked(client, log);
  const t0 = performance.now();
  try {
    if (transaction) await db.query('BEGIN');
    const result = await fn(db);
    if (transaction) await db.query('COMMIT');
    return { result, ms: +(performance.now() - t0).toFixed(2), statements: log };
  } catch (err) {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    err.statements = log;
    err.ms = +(performance.now() - t0).toFixed(2);
    throw err;
  } finally {
    client.release();
  }
}

function compact(sql) {
  return sql.replace(/\s+/g, ' ').trim();
}
function shortParams(params) {
  return params.length > 8 ? [...params.slice(0, 8), `… ${params.length - 8} more`] : params;
}

/** Multi-row INSERT in chunks (used by the seed script). */
// COPY text format: tab-separated, \N for NULL, backslash escapes.
function copyValue(v) {
  if (v === null || v === undefined) return '\\N';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'boolean') return v ? 't' : 'f';
  return String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r');
}

/** Bulk load with COPY FROM STDIN: several times faster than multi-row INSERTs. */
export async function copyRows(client, table, columns, rows) {
  if (!rows.length) return;
  const stream = client.query(copyFrom(`COPY ${table} (${columns.join(',')}) FROM STDIN`));
  const body = rows.map((r) => r.map(copyValue).join('\t')).join('\n') + '\n';
  await pipeline(Readable.from([body]), stream);
}

export async function bulkInsert(client, table, columns, rows, chunkParams = 30000) {
  if (!rows.length) return;
  const per = Math.max(1, Math.floor(chunkParams / columns.length));
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per);
    const params = [];
    const values = chunk.map((r) => {
      const ph = r.map((v) => { params.push(v); return `$${params.length}`; });
      return `(${ph.join(',')})`;
    });
    await client.query(`INSERT INTO ${table} (${columns.join(',')}) VALUES ${values.join(',')}`, params);
  }
}

/**
 * Runs fn(db) inside a transaction that is ALWAYS rolled back, recording every
 * statement. Used by the Setup panel's PostgreSQL preview: real statements,
 * real row counts and real errors, but no change to the data.
 * BEGIN / COMMIT / ROLLBACK issued by the data-access code become savepoints.
 */
export async function previewPg(fn) {
  const client = await getPool().connect();
  const statements = [];
  const db = {
    async query(text, params = []) {
      const verb = text.trim().toUpperCase();
      const exec = verb === 'BEGIN' ? 'SAVEPOINT lab_preview'
        : verb === 'COMMIT' ? 'RELEASE SAVEPOINT lab_preview'
          : verb === 'ROLLBACK' ? 'ROLLBACK TO SAVEPOINT lab_preview' : text;
      const t0 = performance.now();
      try {
        const res = await client.query(exec, params);
        statements.push({ sql: text.trim(), params, rows: res.rows?.length ?? 0, rowCount: res.rowCount, ms: +(performance.now() - t0).toFixed(2) });
        return res;
      } catch (err) {
        statements.push({ sql: text.trim(), params, error: err.message, ms: +(performance.now() - t0).toFixed(2) });
        throw err;
      }
    },
  };
  let result;
  let error = null;
  const t0 = performance.now();
  try {
    await client.query('BEGIN');
    result = await fn(db);
  } catch (e) {
    error = e.message;
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
  return { result, error, statements, ms: +(performance.now() - t0).toFixed(2) };
}
