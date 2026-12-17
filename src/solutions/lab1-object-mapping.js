// =============================================================
//  LAB 1 — Direct object mapping
// =============================================================
// The application works with ONE customer object:
//
//   { _id, firstName, lastName, email, company, segment, status, customerType,
//     loyaltyTier, loyaltyPoints, gender, occupation, accountManager, dob, annualSpend,
//     tags:        [ "VIP", ... ],
//     preferences: { language, contactChannel, marketingConsent, smsConsent, ... },
//     addresses:   [ { type, street, city, country, phones: [ {type, number} ] } ],
//     interests:   [ "football", ... ],
//     orders:      [ { orderId, date, status, total, items: [ {sku, name, qty, price} ] } ] }
//
// The relational side (src/sql/customerDal.js) needs 8 tables, a transaction,
// one INSERT per row and ~60 lines of "unwind" code to rebuild the object.
// Your job: do the same with MongoDB — then change parts of the object in
// place (steps 1.3–1.6) without reading and rewriting the whole document.
//
// `db` is a connected MongoDB Db object (node driver). Collection: "customers"
// Docs: https://www.mongodb.com/docs/drivers/node/current/
// =============================================================
import { Lab } from '../todo.js';

/**
 * Step 1.1: save the whole customer object into "customers".
 * Return the inserted id.  Hint: insertOne
 */
export async function saveCustomer(db, customer) {
  // ▶ LAB 1.1
  const result = await db.collection('customers').insertOne(customer);
  return result.insertedId;
  // ◀ LAB 1.1
}

/**
 * Step 1.2: read one customer back by its _id (or null).
 * Hint: findOne({ _id: id })
 */
export async function findCustomerById(db, id) {
  // ▶ LAB 1.2
  return db.collection('customers').findOne({ _id: id });
  // ◀ LAB 1.2
}

/**
 * Step 1.3: change only the fields in `changes`: top-level ones such as { segment: 'Enterprise' }
 * or nested ones such as { 'preferences.smsConsent': true } (dot notation reaches into the sub-document).
 * Return the number of modified documents.  Hint: updateOne + $set
 */
export async function updateProfile(db, id, changes) {
  // ▶ LAB 1.3
  const r = await db.collection('customers').updateOne({ _id: id }, { $set: changes });
  return r.modifiedCount;
  // ◀ LAB 1.3
}

/**
 * Step 1.4: append `address` ({ type, street, city, country, phones: [] })
 * to the addresses array.  Hint: updateOne + $push
 */
export async function addAddress(db, id, address) {
  // ▶ LAB 1.4
  const r = await db.collection('customers').updateOne({ _id: id }, { $push: { addresses: address } });
  return r.modifiedCount;
  // ◀ LAB 1.4
}

/**
 * Step 1.5: add `phone` ({ type, number }) to the address in `city`.
 * Hint: match the element in the filter, then push through the positional $:
 *   { _id: id, 'addresses.city': city }  ->  { $push: { 'addresses.$.phones': phone } }
 */
export async function addPhone(db, id, city, phone) {
  // ▶ LAB 1.5
  const r = await db.collection('customers').updateOne(
    { _id: id, 'addresses.city': city },
    { $push: { 'addresses.$.phones': phone } }
  );
  return r.modifiedCount;
  // ◀ LAB 1.5
}

/**
 * Step 1.6: remove one value from the interests array.
 * Hint: updateOne + $pull
 */
export async function removeInterest(db, id, interest) {
  // ▶ LAB 1.6
  const r = await db.collection('customers').updateOne({ _id: id }, { $pull: { interests: interest } });
  return r.modifiedCount;
  // ◀ LAB 1.6
}
