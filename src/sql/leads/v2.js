// ===== Relational DAL — Lead, application VERSION 2 =====
// NEW requirement: also store  title, contactDate
// -> DDL change + INSERT change + SELECT change + mapping change

export const migration = [
  'ALTER TABLE leads ADD COLUMN title TEXT',
  'ALTER TABLE leads ADD COLUMN contact_date DATE',
];

export async function saveLead(db, lead) {
  await db.query(
    'INSERT INTO leads (id, name, company, title, contact_date) VALUES ($1, $2, $3, $4, $5)',
    [lead._id, lead.name, lead.company, lead.title, lead.contactDate]
  );
}

export async function fetchLead(db, id) {
  const { rows } = await db.query('SELECT id, name, company, title, contact_date FROM leads WHERE id = $1', [id]);
  if (!rows.length) return null;
  const r = rows[0];
  return { _id: r.id, name: r.name, company: r.company, title: r.title, contactDate: r.contact_date };
}
