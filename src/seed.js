// Seeds BOTH databases with the same CRM data:
//   PostgreSQL: normalized tables (customers, addresses, phones, ...)
//   MongoDB:    one document per customer + one "interactions" collection
// Usage: npm run seed            (SEED_CUSTOMERS in .env, default 20000)
//
// Built for 1,000,000 customers too: PostgreSQL loads with COPY and builds its
// secondary indexes after the data is in; both databases are written at the
// same time; MongoDB gets its indexes at the end.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { connectMongo, closeMongo } from './db/mongo.js';
import { getPool, closePostgres, copyRows } from './db/postgres.js';
import { createAppIndexes } from './db/appIndexes.js';
import { makeCustomer, makeInteraction, rng, DATA_MODEL } from './data/generator.js';
import { resetLeads, state, saveState } from './leadsState.js';
import { writeState } from './state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BATCH = 2000;
const secs = (ms) => (ms < 90000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`);

export async function seed({ customers: total = config.seedCustomers, log = console.log, progress = () => {} } = {}) {
  const t0 = Date.now();
  const db = await connectMongo();
  const pool = getPool();
  const pg = await pool.connect();
  try {
    writeState('seed', null);
    // Tables first; the secondary indexes are built after the load (much faster
    // than maintaining them row by row).
    log(`Creating relational schema in PostgreSQL ...`);
    const schema = fs.readFileSync(path.join(__dirname, 'sql', 'schema.sql'), 'utf8');
    const indexSql = schema.split('\n').filter((l) => /^CREATE INDEX/i.test(l));
    await pg.query(schema.split('\n').filter((l) => !/^CREATE INDEX/i.test(l)).join('\n'));
    // The generated data is consistent, so skip the per-row foreign-key checks
    // during the load (needs a superuser, as in docker compose; else they stay on).
    await pg.query("SET session_replication_role = replica").catch(() => {});

    log(`Dropping MongoDB collections ...`);
    for (const c of ['customers', 'interactions', 'leads']) await db.collection(c).drop().catch(() => {});

    const r = rng(7);
    const tLoad = Date.now();
    let interactionId = 1;
    const counts = { customers: 0, tags: 0, prefs: 0, addresses: 0, phones: 0, interests: 0, orders: 0, items: 0, interactions: 0 };
    let addressId = 1;
    let phoneId = 1;
    let itemId = 1;

    for (let start = 1; start <= total; start += BATCH) {
      const end = Math.min(total, start + BATCH - 1);
      const docs = [];
      const rows = { customers: [], tags: [], prefs: [], addresses: [], phones: [], interests: [], orders: [], items: [] };
      const ints = { all: [], calls: [], emails: [], meetings: [], attendees: [], tickets: [], tags: [], visits: [], pages: [] };

      for (let id = start; id <= end; id++) {
        const c = makeCustomer(id);
        docs.push(c);
        rows.customers.push([c._id, c.firstName, c.lastName, c.email, c.company, c.segment, c.status, c.customerType, c.loyaltyTier,
          c.loyaltyPoints, c.gender, c.occupation, c.accountManager, c.dob, c.annualSpend, c.createdAt]);
        c.tags.forEach((t, ti) => rows.tags.push([c._id, t, ti]));
        const p = c.preferences;
        rows.prefs.push([c._id, p.language, p.contactChannel, p.marketingConsent, p.smsConsent, p.favoriteCategory, p.notification]);
        c.addresses.forEach((a, ai) => {
          const aid = addressId++;
          rows.addresses.push([aid, c._id, a.type, a.street, a.city, a.country, ai]);
          a.phones.forEach((p, pi) => rows.phones.push([phoneId++, aid, p.type, p.number, pi]));
        });
        c.interests.forEach((i, ii) => rows.interests.push([c._id, i, ii]));
        c.orders.forEach((o) => {
          rows.orders.push([o.orderId, c._id, o.date, o.status, o.total]);
          o.items.forEach((it, ii) => rows.items.push([itemId++, o.orderId, it.sku, it.name, it.qty, it.price, ii]));
        });

        const nInt = r.int(2, 10);
        for (let k = 0; k < nInt; k++) {
          const i = makeInteraction(interactionId++, c._id, r);
          ints.all.push(i);
          if (i.type === 'call') ints.calls.push([i._id, i.customerId, i.ts, i.agent, i.direction, i.durationSec, i.outcome]);
          if (i.type === 'email') ints.emails.push([i._id, i.customerId, i.ts, i.campaign, i.subject, i.opened, i.clicks]);
          if (i.type === 'meeting') {
            ints.meetings.push([i._id, i.customerId, i.ts, i.agent, i.location, i.agenda]);
            i.attendees.forEach((a) => ints.attendees.push([i._id, a]));
          }
          if (i.type === 'ticket') {
            ints.tickets.push([i._id, i.customerId, i.ts, i.priority, i.status, i.slaHours]);
            i.tags.forEach((t) => ints.tags.push([i._id, t]));
          }
          if (i.type === 'webVisit') {
            ints.visits.push([i._id, i.customerId, i.ts, i.device, i.referrer, i.sessionSec]);
            i.pages.forEach((p) => ints.pages.push([i._id, p]));
          }
        }
      }

      const writePg = async () => {
      await copyRows(pg, 'customers', ['id', 'first_name', 'last_name', 'email', 'company', 'segment', 'status', 'customer_type', 'loyalty_tier',
        'loyalty_points', 'gender', 'occupation', 'account_manager', 'dob', 'annual_spend', 'created_at'], rows.customers);
      await copyRows(pg, 'customer_tags', ['customer_id', 'tag', 'position'], rows.tags);
      await copyRows(pg, 'customer_preferences', ['customer_id', 'language', 'contact_channel', 'marketing_consent', 'sms_consent', 'favorite_category', 'notification'], rows.prefs);
      await copyRows(pg, 'addresses', ['id', 'customer_id', 'type', 'street', 'city', 'country', 'position'], rows.addresses);
      await copyRows(pg, 'phones', ['id', 'address_id', 'type', 'number', 'position'], rows.phones);
      await copyRows(pg, 'customer_interests', ['customer_id', 'interest', 'position'], rows.interests);
      await copyRows(pg, 'orders', ['id', 'customer_id', 'order_date', 'status', 'total'], rows.orders);
      await copyRows(pg, 'order_items', ['id', 'order_id', 'sku', 'name', 'qty', 'price', 'position'], rows.items);
      await copyRows(pg, 'calls', ['id', 'customer_id', 'ts', 'agent', 'direction', 'duration_sec', 'outcome'], ints.calls);
      await copyRows(pg, 'emails', ['id', 'customer_id', 'ts', 'campaign', 'subject', 'opened', 'clicks'], ints.emails);
      await copyRows(pg, 'meetings', ['id', 'customer_id', 'ts', 'agent', 'location', 'agenda'], ints.meetings);
      await copyRows(pg, 'meeting_attendees', ['meeting_id', 'attendee'], ints.attendees);
      await copyRows(pg, 'tickets', ['id', 'customer_id', 'ts', 'priority', 'status', 'sla_hours'], ints.tickets);
      await copyRows(pg, 'ticket_tags', ['ticket_id', 'tag'], ints.tags);
      await copyRows(pg, 'web_visits', ['id', 'customer_id', 'ts', 'device', 'referrer', 'session_sec'], ints.visits);
      await copyRows(pg, 'web_visit_pages', ['visit_id', 'page'], ints.pages);

      };
      // both databases at the same time
      await Promise.all([
        writePg(),
        db.collection('customers').insertMany(docs, { ordered: false }),
        db.collection('interactions').insertMany(ints.all, { ordered: false }),
      ]);

      counts.customers += docs.length;
      counts.tags += rows.tags.length;
      counts.prefs += rows.prefs.length;
      counts.addresses += rows.addresses.length;
      counts.phones += rows.phones.length;
      counts.interests += rows.interests.length;
      counts.orders += rows.orders.length;
      counts.items += rows.items.length;
      counts.interactions += ints.all.length;
      const every = Math.max(BATCH, Math.round(total / 20 / BATCH) * BATCH);
      if (end === total || end % every === 0) {
        const spent = Date.now() - tLoad;
        log(`  ${end.toLocaleString()} / ${total.toLocaleString()} customers  (${secs(spent)}${end < total ? `, about ${secs((spent / end) * (total - end))} left` : ''})`);
      }
      progress(end, total);
    }

    await pg.query('SET session_replication_role = DEFAULT').catch(() => {});
    log(`Building indexes (PostgreSQL: ${indexSql.length}, MongoDB: the app's own; Lab 5 adds the rest) ...`);
    const tIdx = Date.now();
    await Promise.all([
      (async () => { for (const sql of indexSql) await pg.query(sql); })(),
      createAppIndexes(db),
    ]);
    log(`  indexes built in ${secs(Date.now() - tIdx)}`);

    // keep sequences ahead of the explicit ids we inserted
    for (const t of ['customers', 'addresses', 'phones', 'orders', 'order_items']) {
      await pg.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), (SELECT COALESCE(MAX(id), 1) FROM ${t}))`);
    }
    await pg.query('ANALYZE');

    log('Resetting Lab 2 (leads) to version 1 ...');
    await resetLeads(pg, db);

    state.nextCustomerId = total + 1;
    state.firstNewCustomerId = total + 1;
    state.nextInteractionId = interactionId;
    saveState();
    // marker: the data is complete (an interrupted seed leaves no marker)
    writeState('seed', { customers: total, interactions: counts.interactions, at: new Date().toISOString(), mongoDb: config.mongoDb, model: DATA_MODEL });

    const relRows = counts.customers + counts.tags + counts.prefs + counts.addresses + counts.phones + counts.interests + counts.orders + counts.items;
    log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    log(`  PostgreSQL: ${relRows.toLocaleString()} rows across 8 tables for ${counts.customers.toLocaleString()} customers`);
    log(`  MongoDB:    ${counts.customers.toLocaleString()} customer documents`);
    log(`  Interactions: ${counts.interactions.toLocaleString()} (8 tables in PostgreSQL, 1 collection in MongoDB)`);
    return counts;
  } finally {
    pg.release();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  seed()
    .catch((e) => {
      console.error('\nSeed failed:', e.message);
      console.error('Are both databases running?  docker compose up -d');
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeMongo();
      await closePostgres();
    });
}
