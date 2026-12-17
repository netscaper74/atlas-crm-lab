// ===== Relational DAL — Lead, application VERSION 1 =====
// Requirement: for each lead store  id, name, company

export const migration = [
  `CREATE TABLE leads (
     id       BIGINT PRIMARY KEY,
     name     TEXT NOT NULL,
     company  TEXT
   )`,
];

export async function saveLead(db, lead) {
  await db.query(
    'INSERT INTO leads (id, name, company) VALUES ($1, $2, $3)',
    [lead._id, lead.name, lead.company]
  );
}

export async function fetchLead(db, id) {
  const { rows } = await db.query('SELECT id, name, company FROM leads WHERE id = $1', [id]);
  if (!rows.length) return null;
  const r = rows[0];
  return { _id: r.id, name: r.name, company: r.company };
}
