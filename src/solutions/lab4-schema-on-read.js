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
  return db.collection('interactions').find({ customerId }).sort({ ts: -1 }).limit(50).toArray();
  // ◀ LAB 4.1
}

/**
 * Step 4.2: store an interaction of any type, including new ones such as "whatsapp".
 * Return the inserted id.  Hint: insertOne
 */
export async function insertInteraction(db, interaction) {
  // ▶ LAB 4.2
  const result = await db.collection('interactions').insertOne(interaction);
  return result.insertedId;
  // ◀ LAB 4.2
}

/**
 * Step 4.3: calls of at least `minSec` seconds, longest first, top 20.
 * Hint: filter on type AND durationSec ($gte), sort durationSec descending.
 */
export async function findLongCalls(db, minSec) {
  // ▶ LAB 4.3
  return db.collection('interactions')
    .find({ type: 'call', durationSec: { $gte: minSec } })
    .sort({ durationSec: -1 })
    .limit(20)
    .toArray();
  // ◀ LAB 4.3
}

/**
 * Step 4.4 (bonus): require the COMMON fields only, so every type keeps its own:
 * customerId (int or long), type (string), ts (date).
 * Hint: db.command({ collMod: 'interactions', validator: { $jsonSchema: { ... } } })
 */
export async function applyInteractionValidator(db) {
  // ▶ LAB 4.4
  return db.command({
    collMod: 'interactions',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['customerId', 'type', 'ts'],
        properties: {
          customerId: { bsonType: ['int', 'long'] },
          type: { bsonType: 'string' },
          ts: { bsonType: 'date' },
        },
      },
    },
    validationLevel: 'strict',
    validationAction: 'error',
  });
  // ◀ LAB 4.4
}
