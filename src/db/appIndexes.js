// Indexes the CRM screens need on MongoDB, the counterparts of the relational
// indexes in src/sql/schema.sql (foreign keys, sorting, the activity feed).
// They are created when the sample data is loaded.
//
// The Lab 5 indexes are NOT here: you create those yourself. Two of them build
// on these: 5.4 starts from the plain annualSpend index (it works, but examines
// every big spender in every country) and 5.5 from the customerId index (it
// finds the documents, then sorts them in memory).
export const APP_INDEXES = {
  customers: [
    { key: { annualSpend: -1, _id: 1 }, name: 'app_spend' },              // Customers list, default sort
    { key: { lastName: 1, firstName: 1, _id: 1 }, name: 'app_name' },     // Customers list, sort by name
    { key: { createdAt: -1, _id: 1 }, name: 'app_newest' },               // Customers list, newest first
    { key: { 'orders.date': -1 }, name: 'app_order_date' },              // Orders, newest first
  ],
  interactions: [
    { key: { customerId: 1 }, name: 'app_customer' },                     // like a foreign-key index
    { key: { ts: -1 }, name: 'app_ts' },                                  // Activity feed, newest first
  ],
};

export async function createAppIndexes(db) {
  for (const [coll, specs] of Object.entries(APP_INDEXES)) {
    await db.collection(coll).createIndexes(specs);
  }
}
