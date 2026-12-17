// ===== Relational DAL — Lead, application VERSION 3 =====
// NEW requirement: zero to N phone numbers per lead
// -> a new child table, a transaction for the save, a JOIN for the fetch,
//    and code to "unwind" the joined rows back into an object.

export const migration = [
  `CREATE TABLE lead_phones (
     lead_id  BIGINT NOT NULL REFERENCES leads(id),
     type     TEXT,
     number   TEXT
   )`,
  'CREATE INDEX lead_phones_lead_idx ON lead_phones(lead_id)',
];

export async function saveLead(db, lead) {
  await db.query('BEGIN');
  try {
    await db.query(
      'INSERT INTO leads (id, name, company, title, contact_date) VALUES ($1, $2, $3, $4, $5)',
      [lead._id, lead.name, lead.company, lead.title, lead.contactDate]
    );
    for (const p of lead.phones || []) {
      await db.query('INSERT INTO lead_phones (lead_id, type, number) VALUES ($1, $2, $3)', [lead._id, p.type, p.number]);
    }
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
}

export async function fetchLead(db, id) {
  const { rows } = await db.query(
    `SELECT l.id, l.name, l.company, l.title, l.contact_date, p.type, p.number
       FROM leads l, lead_phones p
      WHERE p.lead_id = l.id AND l.id = $1`,
    [id]
  );
  let lead = null;
  for (const r of rows) {
    if (!lead) lead = { _id: r.id, name: r.name, company: r.company, title: r.title, contactDate: r.contact_date, phones: [] };
    lead.phones.push({ type: r.type, number: r.number });
  }
  return lead;
}
