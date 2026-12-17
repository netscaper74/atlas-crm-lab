// =============================================================
//  LAB 2 — Faster iteration (v1 -> v2 -> v3)
// =============================================================
// The product team keeps changing the "Lead" object:
//   v1: { _id, name, company }
//   v2: + title, contactDate                (new simple fields)
//   v3: + phones: [ { type, number } ]      (zero-to-N list)
//
// On the relational side every version needs DDL, a migration run before
// the release, and changes to INSERT / SELECT / mapping code
// (see src/sql/leads/v1.js, v2.js, v3.js, v3_1.js).
//
// Write the MongoDB version ONCE, for v1, then deploy v2 and v3 from the UI
// WITHOUT touching this file again. Collection: "leads"
// =============================================================
import { Lab } from '../todo.js';

/**
 * Step 2.1: save a lead of any version into "leads".  Hint: insertOne
 */
export async function saveLead(db, lead) {
  // ▶ LAB 2.1
  await db.collection('leads').insertOne(lead);
  // ◀ LAB 2.1
}

/**
 * Step 2.2: fetch one lead by _id (or null).  Hint: findOne
 */
export async function findLeadById(db, id) {
  // ▶ LAB 2.2
  return db.collection('leads').findOne({ _id: id });
  // ◀ LAB 2.2
}

/**
 * Step 2.3: count leads per schema version: [ { _id: 1, count: 5000 }, ... ].
 * v1 leads have no schemaVersion field: group by { $ifNull: ['$schemaVersion', 1] }, sort by _id.
 */
export async function countLeadsBySchemaVersion(db) {
  // ▶ LAB 2.3
  return db.collection('leads').aggregate([
    { $group: { _id: { $ifNull: ['$schemaVersion', 1] }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).toArray();
  // ◀ LAB 2.3
}
