// =============================================================
//  LAB 3 — Read performance: the "Customer 360" screen
// =============================================================
// The Customer 360 screen needs the customer + addresses + phones +
// interests + orders + order items.
//   Relational: an 8-table JOIN (row explosion) or 8 separate queries.
//   MongoDB:    one document, one index lookup.
//
// The full-document read reuses findCustomerById from Lab 1 — finish Lab 1 first.
// =============================================================
import { Lab } from '../todo.js';

/**
 * Step 3.1: explain the Customer 360 lookup (find by _id) with 'executionStats'.
 * Hint: find({ _id: id }).explain('executionStats')
 */
export async function explainFindCustomer(db, id) {
  // ▶ LAB 3.1
  return db.collection('customers').find({ _id: id }).explain('executionStats');
  // ◀ LAB 3.1
}

/**
 * Step 3.2: the quick view needs firstName, lastName, email, segment, annualSpend,
 * only the first address and only the 3 latest orders (stored newest first).
 * Hint: findOne with a projection; { $slice: n } keeps part of an array.
 */
export async function findCustomerCard(db, id) {
  // ▶ LAB 3.2
  return db.collection('customers').findOne(
    { _id: id },
    {
      projection: {
        firstName: 1, lastName: 1, email: 1, segment: 1, annualSpend: 1,
        addresses: { $slice: 1 },
        orders: { $slice: 3 },
      },
    }
  );
  // ◀ LAB 3.2
}
