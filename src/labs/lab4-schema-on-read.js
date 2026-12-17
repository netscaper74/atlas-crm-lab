// =============================================================
//  LAB 4 — Flexible schema / polymorphism ("schema on read")
// =============================================================
// A CRM records many KINDS of interactions with a customer. They share
// { _id, customerId, type, ts } but every type has its own attributes:
//   call     { agent, direction, durationSec, outcome }
//   email    { campaign, subject, opened, clicks }
//   meeting  { agent, location, agenda, attendees: [..] }
//   ticket   { priority, status, slaHours, tags: [..] }
//   webVisit { device, referrer, pages: [..], sessionSec }
//
// Relational: 5 tables + 3 child tables, and the timeline is an 8-table
// UNION ALL padded with NULLs (src/sql/interactionsDal.js).
// MongoDB: ONE collection "interactions", each document carries its own shape.
// =============================================================
import { Lab } from '../todo.js';

/**
 * Step 4.1: the 50 latest interactions of ANY type for one customer, newest first.
 * Hint: find({ customerId }).sort({ ts: -1 }).limit(50).toArray()
 */
export async function getTimeline(db, customerId) {
  // ▶ LAB 4.1
  throw Lab.todo('4.1');
  // ◀ LAB 4.1
}

/**
 * Step 4.2: store an interaction of any type, including new ones such as "whatsapp".
 * Return the inserted id.  Hint: insertOne
 */
export async function insertInteraction(db, interaction) {
  // ▶ LAB 4.2
  throw Lab.todo('4.2');
  // ◀ LAB 4.2
}

/**
 * Step 4.3: calls of at least `minSec` seconds, longest first, top 20.
 * Hint: filter on type AND durationSec ($gte), sort durationSec descending.
 */
export async function findLongCalls(db, minSec) {
  // ▶ LAB 4.3
  throw Lab.todo('4.3');
  // ◀ LAB 4.3
}

/**
 * Step 4.4 (bonus): require the COMMON fields only, so every type keeps its own:
 * customerId (int or long), type (string), ts (date).
 * Hint: db.command({ collMod: 'interactions', validator: { $jsonSchema: { ... } } })
 */
export async function applyInteractionValidator(db) {
  // ▶ LAB 4.4
  throw Lab.todo('4.4');
  // ◀ LAB 4.4
}
