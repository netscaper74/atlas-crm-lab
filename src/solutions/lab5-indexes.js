// =============================================================
//  LAB 5 — Indexing rich documents
// =============================================================
// Documents contain arrays and arrays of sub-documents, and MongoDB can
// index INSIDE them (multikey indexes), combine fields (compound indexes),
// and index only part of a collection (partial indexes).
//
// For each scenario fill in:
//   filter: a function that receives the parameters and returns the query filter
//   sort:   (already given where needed)
//   index:  the index key specification, e.g. { someField: 1 }
//
// Then in the CRM: Database -> Indexes -> Run query (COLLSCAN) ->
// Create index -> Run query again (IXSCAN).
// =============================================================
import { Lab } from '../todo.js';

export const scenarios = {
  // 5.1 Multikey index on an array of strings  (customers)
  // Customers interested in football. Document: { interests: ['football', 'movies'] }
  byInterest: {
    // ▶ LAB 5.1
    filter: ({ interest }) => ({ interests: interest }),
    index: { interests: 1 },
    // ◀ LAB 5.1
  },

  // 5.2 Compound multikey index on an array of sub-documents  (customers)
  // Customers with a WORK address in Dubai: city and type must match the SAME
  // array element, so use $elemMatch.
  workAddressInCity: {
    // ▶ LAB 5.2
    filter: ({ city, type }) => ({ addresses: { $elemMatch: { city, type } } }),
    index: { 'addresses.city': 1, 'addresses.type': 1 },
    // ◀ LAB 5.2
  },

  // 5.3 Index on a nested array (an array inside an array)  (customers)
  // Caller ID: who owns this number? Dot notation goes through arrays: 'addresses.phones.number'
  callerId: {
    // ▶ LAB 5.3
    filter: ({ number }) => ({ 'addresses.phones.number': number }),
    index: { 'addresses.phones.number': 1 },
    // ◀ LAB 5.3
  },

  // 5.4 Compound index: Equality, then Sort / Range (ESR)  (customers)
  // Customers with an address in a country, spending more than minSpend, biggest first.
  bigSpendersInCountry: {
    sort: { annualSpend: -1 },
    // ▶ LAB 5.4
    filter: ({ country, minSpend }) => ({ 'addresses.country': country, annualSpend: { $gt: minSpend } }),
    index: { 'addresses.country': 1, annualSpend: -1 },
    // ◀ LAB 5.4
  },

  // 5.5 Equality + sort  (interactions)
  // All interactions of one customer, newest first (the Lab 4 timeline).
  timeline: {
    sort: { ts: -1 },
    // ▶ LAB 5.5
    filter: ({ customerId }) => ({ customerId }),
    index: { customerId: 1, ts: -1 },
    // ◀ LAB 5.5
  },

  // 5.6 (bonus) Partial index on a polymorphic collection  (interactions)
  // Calls longer than minSec, longest first. Only calls have durationSec: index just those
  // with indexOptions: { partialFilterExpression: { type: 'call' } }. The query must include type: 'call'.
  longCalls: {
    sort: { durationSec: -1 },
    // ▶ LAB 5.6
    filter: ({ minSec }) => ({ type: 'call', durationSec: { $gte: minSec } }),
    index: { durationSec: -1 },
    indexOptions: { partialFilterExpression: { type: 'call' } },
    // ◀ LAB 5.6
  },
};
