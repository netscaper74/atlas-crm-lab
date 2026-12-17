// CRM screens on PostgreSQL (lists, dashboard, activity feed, leads list).
// Lab-specific relational code lives in src/sql/*.

const SORTS = {
  spend: 'c.annual_spend DESC, c.id',
  newest: 'c.created_at DESC, c.id',
  name: 'c.last_name, c.first_name, c.id',
};

export async function listCustomers(db, f) {
  const where = [];
  const params = [];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  for (const word of (f.q || '').trim().split(/\s+/).filter(Boolean)) {
    const ph = p(`%${word}%`);
    where.push(`(c.first_name ILIKE ${ph} OR c.last_name ILIKE ${ph} OR c.email ILIKE ${ph})`);
  }
  if (f.segment) where.push(`c.segment = ${p(f.segment)}`);
  if (f.interest) where.push(`EXISTS (SELECT 1 FROM customer_interests i WHERE i.customer_id = c.id AND i.interest = ${p(f.interest)})`);
  if (f.city) where.push(`EXISTS (SELECT 1 FROM addresses a WHERE a.customer_id = c.id AND a.city = ${p(f.city)}${f.type ? ` AND a.type = ${p(f.type)}` : ''})`);
  else if (f.type) where.push(`EXISTS (SELECT 1 FROM addresses a WHERE a.customer_id = c.id AND a.type = ${p(f.type)})`);
  if (f.country) where.push(`EXISTS (SELECT 1 FROM addresses a WHERE a.customer_id = c.id AND a.country = ${p(f.country)})`);
  if (f.minSpend) where.push(`c.annual_spend > ${p(f.minSpend)}`);
  if (f.phone) where.push(`EXISTS (SELECT 1 FROM phones ph JOIN addresses a ON a.id = ph.address_id WHERE a.customer_id = c.id AND ph.number = ${p(f.phone)})`);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const total = (await db.query(`SELECT COUNT(*)::int AS n FROM customers c ${w}`, params)).rows[0].n;
  const { rows } = await db.query(
    `SELECT c.id, c.first_name, c.last_name, c.email, c.company, c.segment, c.annual_spend, c.status, c.loyalty_tier,
            (SELECT a.city || ', ' || a.country FROM addresses a WHERE a.customer_id = c.id ORDER BY a.position LIMIT 1) AS location,
            (SELECT array_agg(i.interest ORDER BY i.position) FROM customer_interests i WHERE i.customer_id = c.id) AS interests
       FROM customers c ${w}
      ORDER BY ${SORTS[f.sort] || SORTS.spend}
      LIMIT ${f.size} OFFSET ${f.page * f.size}`,
    params
  );
  return {
    total,
    rows: rows.map((r) => ({
      _id: r.id, firstName: r.first_name, lastName: r.last_name, email: r.email, company: r.company,
      segment: r.segment, annualSpend: r.annual_spend, location: r.location, interests: r.interests || [],
      status: r.status, loyaltyTier: r.loyalty_tier,
    })),
  };
}

export async function dashboard(db) {
  const kpi = (await db.query(`
    SELECT (SELECT COUNT(*)::int FROM customers) AS customers,
           (SELECT ROUND(AVG(annual_spend))::int FROM customers) AS avg_spend,
           (SELECT COALESCE(SUM(total), 0) FROM orders WHERE status IN ('paid', 'shipped')) AS revenue,
           (SELECT COUNT(*)::int FROM tickets WHERE status IN ('open', 'pending')) AS open_tickets`)).rows[0];
  const segments = (await db.query('SELECT segment AS _id, COUNT(*)::int AS n FROM customers GROUP BY segment ORDER BY n DESC')).rows;
  const countries = (await db.query('SELECT country AS _id, COUNT(DISTINCT customer_id)::int AS n FROM addresses GROUP BY country ORDER BY n DESC LIMIT 8')).rows;
  const top = (await db.query('SELECT id, first_name, last_name, company, annual_spend FROM customers ORDER BY annual_spend DESC, id LIMIT 5')).rows
    .map((r) => ({ _id: r.id, firstName: r.first_name, lastName: r.last_name, company: r.company, annualSpend: r.annual_spend }));
  const recent = await activityFeed(db, { limit: 8 });
  return {
    customers: kpi.customers, avgSpend: kpi.avg_spend, revenue: kpi.revenue, openTickets: kpi.open_tickets,
    segments, countries, top, recent,
  };
}

const BRANCHES = {
  call: 'calls',
  email: 'emails',
  meeting: 'meetings',
  ticket: 'tickets',
  webVisit: 'web_visits',
};

/** Latest interactions across all customers: one UNION branch per type table. */
export async function activityFeed(db, { type, status, limit = 50 } = {}) {
  const types = type ? [type] : Object.keys(BRANCHES);
  if (types.some((t) => !BRANCHES[t])) {
    // a type with no table (e.g. whatsapp) — show what the database says
    await db.query(`SELECT * FROM ${type.toLowerCase()}_messages LIMIT 1`);
  }
  const union = types
    .map((t) => `SELECT '${t}' AS type, t.id, t.customer_id, t.ts, to_jsonb(t) - 'id' - 'customer_id' - 'ts' AS attrs FROM ${BRANCHES[t]} t${t === 'ticket' && status ? ' WHERE t.status = $1' : ''}`)
    .join('\n UNION ALL\n ');
  const { rows } = await db.query(
    `SELECT f.*, c.first_name, c.last_name
       FROM (${union}) f
       JOIN customers c ON c.id = f.customer_id
      ORDER BY f.ts DESC
      LIMIT ${limit}`,
    type === 'ticket' && status ? [status] : []
  );
  return rows.map((r) => ({ _id: r.id, customerId: r.customer_id, type: r.type, ts: r.ts, ...camel(r.attrs), customer: { firstName: r.first_name, lastName: r.last_name } }));
}

/** Converts a padded UNION row from the timeline query back into an object. */
export function timelineRow(r) {
  const out = {};
  for (const [k, v] of Object.entries(r)) {
    if (v === null) continue;
    if (['attendees', 'tags', 'pages'].includes(k)) out[k] = String(v).split(',');
    else out[k === 'id' ? '_id' : k] = v;
  }
  return camel(out);
}

function camel(o) {
  const out = {};
  for (const [k, v] of Object.entries(o || {})) out[k.replace(/([a-z0-9])_([a-z])/g, (_, a, c) => a + c.toUpperCase())] = v;
  return out;
}

export async function listLeads(db, { limit = 30 } = {}) {
  // after the v3 migration the phones live in their own table
  const hasPhones = (await db.query("SELECT to_regclass('lead_phones') IS NOT NULL AS ok")).rows[0].ok;
  const { rows } = await db.query(hasPhones
    ? `SELECT l.*, COALESCE((SELECT json_agg(json_build_object('type', p.type, 'number', p.number)) FROM lead_phones p WHERE p.lead_id = l.id), '[]') AS phones
         FROM leads l ORDER BY l.id DESC LIMIT ${limit}`
    : `SELECT * FROM leads ORDER BY id DESC LIMIT ${limit}`);
  const total = (await db.query('SELECT COUNT(*)::int AS n FROM leads')).rows[0].n;
  return { total, rows: rows.map((r) => camel({ ...r, _id: r.id, id: undefined })) };
}

/** Quick-view card: profile + first address + 3 latest orders (3 queries). */
export async function customerCard(db, id) {
  const c = (await db.query('SELECT id, first_name, last_name, email, segment, annual_spend FROM customers WHERE id = $1', [id])).rows[0];
  if (!c) return null;
  const addr = (await db.query(
    `SELECT a.type, a.street, a.city, a.country,
            COALESCE(json_agg(json_build_object('type', p.type, 'number', p.number) ORDER BY p.position) FILTER (WHERE p.id IS NOT NULL), '[]') AS phones
       FROM addresses a LEFT JOIN phones p ON p.address_id = a.id
      WHERE a.customer_id = $1 AND a.position = (SELECT MIN(position) FROM addresses WHERE customer_id = $1)
      GROUP BY a.id`, [id])).rows;
  const orders = (await db.query(
    `SELECT o.id AS "orderId", o.order_date AS date, o.status, o.total,
            COALESCE(json_agg(json_build_object('sku', i.sku, 'name', i.name, 'qty', i.qty, 'price', i.price) ORDER BY i.position) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
       FROM (SELECT * FROM orders WHERE customer_id = $1 ORDER BY order_date DESC LIMIT 3) o
       LEFT JOIN order_items i ON i.order_id = o.id
      GROUP BY o.id, o.order_date, o.status, o.total
      ORDER BY o.order_date DESC`, [id])).rows;
  return { _id: c.id, firstName: c.first_name, lastName: c.last_name, email: c.email, segment: c.segment, annualSpend: c.annual_spend, addresses: addr, orders };
}

export async function longCalls(db, minSec) {
  const { rows } = await db.query(
    `SELECT k.id, k.customer_id, k.ts, k.agent, k.direction, k.duration_sec, k.outcome, c.first_name, c.last_name
       FROM calls k JOIN customers c ON c.id = k.customer_id
      WHERE k.duration_sec >= $1 ORDER BY k.duration_sec DESC LIMIT 20`, [minSec]);
  return rows.map((r) => ({ _id: r.id, customerId: r.customer_id, type: 'call', ts: r.ts, agent: r.agent, direction: r.direction, durationSec: r.duration_sec, outcome: r.outcome, customer: { firstName: r.first_name, lastName: r.last_name } }));
}

/** Latest orders across all customers, with counts per status. */
/** Order count and value per status (every order, so cached on large data). */
export async function orderTotals(db) {
  return (await db.query('SELECT status AS _id, COUNT(*)::int AS n, ROUND(SUM(total))::bigint AS total FROM orders GROUP BY status ORDER BY n DESC')).rows;
}

export async function listOrders(db, { status, limit = 50 } = {}) {
  const params = status ? [status] : [];
  const { rows } = await db.query(
    `SELECT o.id, o.order_date, o.status, o.total, o.customer_id, c.first_name, c.last_name,
            (SELECT COUNT(*)::int FROM order_items i WHERE i.order_id = o.id) AS items
       FROM orders o JOIN customers c ON c.id = o.customer_id
      ${status ? 'WHERE o.status = $1' : ''}
      ORDER BY o.order_date DESC, o.id DESC
      LIMIT ${limit}`, params);
  return {
    rows: rows.map((r) => ({ orderId: r.id, date: r.order_date, status: r.status, total: r.total, items: r.items, customerId: r.customer_id, customer: { firstName: r.first_name, lastName: r.last_name } })),
  };
}
