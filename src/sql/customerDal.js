// Relational data-access code for the Customer object.
// This is what an application (or an ORM, under the hood) has to do to
// persist and rebuild ONE customer across 8 tables.

// row -> object mapping shared by both fetch strategies
function profile(r) {
  return {
    _id: r.id, firstName: r.first_name, lastName: r.last_name, email: r.email, company: r.company, segment: r.segment,
    // the JOIN aliases it: orders also have a "status" column
    status: r.customer_status !== undefined ? r.customer_status : r.status, customerType: r.customer_type, loyaltyTier: r.loyalty_tier, loyaltyPoints: r.loyalty_points,
    gender: r.gender, occupation: r.occupation, accountManager: r.account_manager,
  };
}
function preferences(r) {
  if (r.language === undefined && r.contact_channel === undefined) return undefined;
  if (r.language === null && r.contact_channel === null && r.marketing_consent === null) return undefined;
  return {
    language: r.language, contactChannel: r.contact_channel, marketingConsent: r.marketing_consent,
    smsConsent: r.sms_consent, favoriteCategory: r.favorite_category, notification: r.notification,
  };
}

/** Save: 1 customer -> many INSERTs, wrapped in a transaction by the caller. */
export async function saveCustomer(db, c) {
  const { rows } = await db.query(
    `INSERT INTO customers (id, first_name, last_name, email, company, segment, status, customer_type, loyalty_tier,
                            loyalty_points, gender, occupation, account_manager, dob, annual_spend, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
    [c._id, c.firstName, c.lastName, c.email, c.company, c.segment, c.status, c.customerType, c.loyaltyTier,
     c.loyaltyPoints, c.gender, c.occupation, c.accountManager, c.dob, c.annualSpend, c.createdAt]
  );
  const customerId = rows[0].id;

  for (const [ti, tag] of (c.tags || []).entries()) {
    await db.query('INSERT INTO customer_tags (customer_id, tag, position) VALUES ($1,$2,$3)', [customerId, tag, ti]);
  }
  if (c.preferences) {
    const p = c.preferences;
    await db.query(
      `INSERT INTO customer_preferences (customer_id, language, contact_channel, marketing_consent, sms_consent, favorite_category, notification)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [customerId, p.language, p.contactChannel, p.marketingConsent, p.smsConsent, p.favoriteCategory, p.notification]
    );
  }

  for (const [ai, a] of (c.addresses || []).entries()) {
    const ar = await db.query(
      `INSERT INTO addresses (customer_id, type, street, city, country, position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [customerId, a.type, a.street, a.city, a.country, ai]
    );
    for (const [pi, p] of (a.phones || []).entries()) {
      await db.query(`INSERT INTO phones (address_id, type, number, position) VALUES ($1,$2,$3,$4)`, [ar.rows[0].id, p.type, p.number, pi]);
    }
  }
  for (const [ii, interest] of (c.interests || []).entries()) {
    await db.query(`INSERT INTO customer_interests (customer_id, interest, position) VALUES ($1,$2,$3)`, [customerId, interest, ii]);
  }
  for (const o of c.orders || []) {
    const or = await db.query(
      `INSERT INTO orders (id, customer_id, order_date, status, total) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
      [o.orderId, customerId, o.date, o.status, o.total]
    );
    for (const [ii, it] of (o.items || []).entries()) {
      await db.query(`INSERT INTO order_items (order_id, sku, name, qty, price, position) VALUES ($1,$2,$3,$4,$5,$6)`, [or.rows[0].id, it.sku, it.name, it.qty, it.price, ii]);
    }
  }
  return customerId;
}

/**
 * Fetch strategy A: one big JOIN.
 * One round trip, but 1-to-many joins multiply rows (a cartesian product of
 * tags x addresses x phones x interests x orders x items), and the app must "unwind"
 * the flat rows back into an object.
 */
export async function fetchCustomerJoin(db, id) {
  const { rows } = await db.query(
    `SELECT c.id, c.first_name, c.last_name, c.email, c.company, c.segment, c.status AS customer_status, c.customer_type, c.loyalty_tier,
            c.loyalty_points, c.gender, c.occupation, c.account_manager, c.dob, c.annual_spend, c.created_at,
            pr.language, pr.contact_channel, pr.marketing_consent, pr.sms_consent, pr.favorite_category, pr.notification,
            t.tag, t.position AS t_pos,
            a.id AS address_id, a.type AS address_type, a.street, a.city, a.country, a.position AS a_pos,
            p.id AS phone_id, p.type AS phone_type, p.number, p.position AS p_pos,
            ci.interest, ci.position AS i_pos,
            o.id AS order_id, o.order_date, o.status, o.total,
            oi.id AS item_id, oi.sku, oi.name AS item_name, oi.qty, oi.price, oi.position AS it_pos
       FROM customers c
       LEFT JOIN customer_preferences pr ON pr.customer_id = c.id
       LEFT JOIN customer_tags t       ON t.customer_id = c.id
       LEFT JOIN addresses a           ON a.customer_id = c.id
       LEFT JOIN phones p              ON p.address_id = a.id
       LEFT JOIN customer_interests ci ON ci.customer_id = c.id
       LEFT JOIN orders o              ON o.customer_id = c.id
       LEFT JOIN order_items oi        ON oi.order_id = o.id
      WHERE c.id = $1`,
    [id]
  );
  if (!rows.length) return { customer: null, rowsReturned: 0 };

  // ---- unwind the cartesian product back into one object ----
  const r0 = rows[0];
  const addresses = new Map();
  const interests = new Map();
  const tags = new Map();
  const orders = new Map();
  for (const r of rows) {
    if (r.tag != null) tags.set(r.tag, r.t_pos);
    if (r.address_id != null) {
      if (!addresses.has(r.address_id)) addresses.set(r.address_id, { pos: r.a_pos, value: { type: r.address_type, street: r.street, city: r.city, country: r.country, phones: new Map() } });
      if (r.phone_id != null) addresses.get(r.address_id).value.phones.set(r.phone_id, { pos: r.p_pos, value: { type: r.phone_type, number: r.number } });
    }
    if (r.interest != null) interests.set(r.interest, r.i_pos);
    if (r.order_id != null) {
      if (!orders.has(r.order_id)) orders.set(r.order_id, { orderId: r.order_id, date: r.order_date, status: r.status, total: r.total, items: new Map() });
      if (r.item_id != null) orders.get(r.order_id).items.set(r.item_id, { pos: r.it_pos, value: { sku: r.sku, name: r.item_name, qty: r.qty, price: r.price } });
    }
  }
  const byPos = (m) => [...m.values()].sort((x, y) => x.pos - y.pos).map((x) => x.value);
  const customer = {
    ...profile(r0),
    tags: [...tags.entries()].sort((x, y) => x[1] - y[1]).map((x) => x[0]),
    dob: r0.dob,
    annualSpend: r0.annual_spend,
    createdAt: r0.created_at,
    preferences: preferences(r0),
    addresses: byPos(addresses).map((a) => ({ ...a, phones: byPos(a.phones) })),
    interests: [...interests.entries()].sort((x, y) => x[1] - y[1]).map((x) => x[0]),
    orders: [...orders.values()].sort((x, y) => y.date - x.date).map((o) => ({ ...o, items: byPos(o.items) })),
  };
  return { customer, rowsReturned: rows.length };
}

/**
 * Fetch strategy B: one query per table (what most ORMs do with eager
 * loading). No row explosion, but 6 round trips + stitching code.
 */
export async function fetchCustomerMulti(db, id) {
  const c = (await db.query(`SELECT * FROM customers WHERE id = $1`, [id])).rows[0];
  if (!c) return { customer: null, rowsReturned: 0 };
  const tags = (await db.query(`SELECT tag FROM customer_tags WHERE customer_id = $1 ORDER BY position`, [id])).rows;
  const pref = (await db.query(`SELECT * FROM customer_preferences WHERE customer_id = $1`, [id])).rows[0];
  const addresses = (await db.query(`SELECT * FROM addresses WHERE customer_id = $1 ORDER BY position`, [id])).rows;
  const phones = addresses.length
    ? (await db.query(`SELECT * FROM phones WHERE address_id = ANY($1) ORDER BY position`, [addresses.map((a) => a.id)])).rows
    : [];
  const interests = (await db.query(`SELECT interest FROM customer_interests WHERE customer_id = $1 ORDER BY position`, [id])).rows;
  const orders = (await db.query(`SELECT * FROM orders WHERE customer_id = $1 ORDER BY order_date DESC`, [id])).rows;
  const items = orders.length
    ? (await db.query(`SELECT * FROM order_items WHERE order_id = ANY($1) ORDER BY position`, [orders.map((o) => o.id)])).rows
    : [];

  const customer = {
    ...profile(c),
    tags: tags.map((t) => t.tag),
    dob: c.dob,
    annualSpend: c.annual_spend,
    createdAt: c.created_at,
    preferences: pref ? preferences(pref) : undefined,
    addresses: addresses.map((a) => ({
      type: a.type, street: a.street, city: a.city, country: a.country,
      phones: phones.filter((p) => p.address_id === a.id).map((p) => ({ type: p.type, number: p.number })),
    })),
    interests: interests.map((i) => i.interest),
    orders: orders.map((o) => ({
      orderId: o.id, date: o.order_date, status: o.status, total: o.total,
      items: items.filter((it) => it.order_id === o.id).map((it) => ({ sku: it.sku, name: it.name, qty: it.qty, price: it.price })),
    })),
  };
  if (!customer.preferences) delete customer.preferences;
  return { customer, rowsReturned: 1 + tags.length + (pref ? 1 : 0) + addresses.length + phones.length + interests.length + orders.length + items.length };
}

// ---------------------------------------------------------------------------
// Partial updates. Each touches a different table, often after a lookup.
// ---------------------------------------------------------------------------
const PROFILE_COLUMNS = {
  firstName: 'first_name', lastName: 'last_name', email: 'email', company: 'company', segment: 'segment',
  annualSpend: 'annual_spend', status: 'status', customerType: 'customer_type', occupation: 'occupation',
  accountManager: 'account_manager', loyaltyTier: 'loyalty_tier',
};
const PREFERENCE_COLUMNS = {
  'preferences.language': 'language', 'preferences.contactChannel': 'contact_channel',
  'preferences.marketingConsent': 'marketing_consent', 'preferences.smsConsent': 'sms_consent',
  'preferences.favoriteCategory': 'favorite_category', 'preferences.notification': 'notification',
};

/** Profile fields live in customers, preferences in their own table: one UPDATE per table touched. */
export async function updateProfile(db, id, changes) {
  let updated = 0;
  for (const [table, columns, key] of [['customers', PROFILE_COLUMNS, 'id'], ['customer_preferences', PREFERENCE_COLUMNS, 'customer_id']]) {
    const sets = [];
    const params = [];
    for (const [k, v] of Object.entries(changes)) {
      if (!columns[k]) continue;
      params.push(v);
      sets.push(`${columns[k]} = $${params.length}`);
    }
    if (!sets.length) continue;
    params.push(id);
    const r = await db.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE ${key} = $${params.length}`, params);
    updated = Math.max(updated, r.rowCount);
  }
  return updated;
}

export async function addAddress(db, id, a) {
  const { rows } = await db.query('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM addresses WHERE customer_id = $1', [id]);
  const ar = await db.query(
    'INSERT INTO addresses (customer_id, type, street, city, country, position) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
    [id, a.type, a.street, a.city, a.country, rows[0].pos]
  );
  for (const [pi, p] of (a.phones || []).entries()) {
    await db.query('INSERT INTO phones (address_id, type, number, position) VALUES ($1,$2,$3,$4)', [ar.rows[0].id, p.type, p.number, pi]);
  }
  return 1;
}

export async function addPhone(db, id, city, phone) {
  const { rows } = await db.query('SELECT id FROM addresses WHERE customer_id = $1 AND city = $2 ORDER BY position LIMIT 1', [id, city]);
  if (!rows.length) return 0;
  const pos = await db.query('SELECT COALESCE(MAX(position), -1) + 1 AS pos FROM phones WHERE address_id = $1', [rows[0].id]);
  await db.query('INSERT INTO phones (address_id, type, number, position) VALUES ($1,$2,$3,$4)', [rows[0].id, phone.type, phone.number, pos.rows[0].pos]);
  return 1;
}

export async function removeInterest(db, id, interest) {
  const r = await db.query('DELETE FROM customer_interests WHERE customer_id = $1 AND interest = $2', [id, interest]);
  return r.rowCount;
}

export async function addInterest(db, id, interest) {
  const r = await db.query(
    `INSERT INTO customer_interests (customer_id, interest, position)
     SELECT $1, $2, COALESCE(MAX(position), -1) + 1 FROM customer_interests WHERE customer_id = $1
     ON CONFLICT DO NOTHING`,
    [id, interest]
  );
  return r.rowCount;
}

/** Deleting one customer = deleting from 16 tables, children first. */
export async function deleteCustomer(db, id) {
  await db.query('DELETE FROM order_items WHERE order_id IN (SELECT id FROM orders WHERE customer_id = $1)', [id]);
  await db.query('DELETE FROM orders WHERE customer_id = $1', [id]);
  await db.query('DELETE FROM customer_interests WHERE customer_id = $1', [id]);
  await db.query('DELETE FROM customer_tags WHERE customer_id = $1', [id]);
  await db.query('DELETE FROM customer_preferences WHERE customer_id = $1', [id]);
  await db.query('DELETE FROM phones WHERE address_id IN (SELECT id FROM addresses WHERE customer_id = $1)', [id]);
  await db.query('DELETE FROM addresses WHERE customer_id = $1', [id]);
  await db.query('DELETE FROM meeting_attendees WHERE meeting_id IN (SELECT id FROM meetings WHERE customer_id = $1)', [id]);
  await db.query('DELETE FROM ticket_tags WHERE ticket_id IN (SELECT id FROM tickets WHERE customer_id = $1)', [id]);
  await db.query('DELETE FROM web_visit_pages WHERE visit_id IN (SELECT id FROM web_visits WHERE customer_id = $1)', [id]);
  for (const t of ['calls', 'emails', 'meetings', 'tickets', 'web_visits']) await db.query(`DELETE FROM ${t} WHERE customer_id = $1`, [id]);
  const r = await db.query('DELETE FROM customers WHERE id = $1', [id]);
  return r.rowCount;
}
