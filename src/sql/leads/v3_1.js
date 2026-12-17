// ===== Relational DAL — Lead, VERSION 3.1 (hotfix) =====
// Bug in v3: leads WITHOUT phone numbers (e.g. every lead created by v1/v2)
// came back as "not found" because of the INNER JOIN.
// Fix: LEFT OUTER JOIN  ->  and the unwind logic must now skip NULL phone rows.

export const migration = []; // no DDL, but another code release

export { saveLead } from './v3.js';

export async function fetchLead(db, id) {
  const { rows } = await db.query(
    `SELECT l.id, l.name, l.company, l.title, l.contact_date, p.type, p.number
       FROM leads l
       LEFT OUTER JOIN lead_phones p ON p.lead_id = l.id
      WHERE l.id = $1`,
    [id]
  );
  let lead = null;
  for (const r of rows) {
    if (!lead) lead = { _id: r.id, name: r.name, company: r.company, title: r.title, contactDate: r.contact_date, phones: [] };
    if (r.number !== null) lead.phones.push({ type: r.type, number: r.number });
  }
  return lead;
}
