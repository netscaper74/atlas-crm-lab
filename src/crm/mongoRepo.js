// CRM screens on MongoDB that are not lab steps (lists, dashboard, feed).
// Where a screen uses a lab step (e.g. the customer filters use the Lab 5
// filters you write), the lab module is passed in.
import { NotImplemented, TODO, isTodoValue } from '../todo.js';

const SORTS = { spend: { annualSpend: -1, _id: 1 }, newest: { createdAt: -1, _id: 1 }, name: { lastName: 1, firstName: 1, _id: 1 } };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Calls a Lab 5 scenario filter; a TODO filter becomes a NotImplemented error. */
function scenarioFilter(lab5, key, step, params) {
  const sc = lab5.scenarios?.[key];
  let f = TODO;
  try { f = sc.filter(params); } catch { /* TODO */ }
  if (isTodoValue(f)) throw new NotImplemented(step);
  return f;
}

export function customerFilter(f, lab5) {
  const and = [];
  for (const word of (f.q || '').trim().split(/\s+/).filter(Boolean)) {
    const re = { $regex: esc(word), $options: 'i' };
    and.push({ $or: [{ firstName: re }, { lastName: re }, { email: re }] });
  }
  if (f.segment) and.push({ segment: f.segment });
  if (f.interest) and.push(scenarioFilter(lab5, 'byInterest', '5.1', { interest: f.interest }));
  if (f.city && f.type) and.push(scenarioFilter(lab5, 'workAddressInCity', '5.2', { city: f.city, type: f.type }));
  else if (f.city) and.push({ 'addresses.city': f.city });
  else if (f.type) and.push({ 'addresses.type': f.type });
  if (f.country) and.push(scenarioFilter(lab5, 'bigSpendersInCountry', '5.4', { country: f.country, minSpend: f.minSpend || 0 }));
  else if (f.minSpend) and.push({ annualSpend: { $gt: f.minSpend } });
  if (f.phone) and.push(scenarioFilter(lab5, 'callerId', '5.3', { number: f.phone }));
  return and.length ? { $and: and } : {};
}

export async function listCustomers(db, f, lab5) {
  const filter = customerFilter(f, lab5);
  const coll = db.collection('customers');
  // No filter: the collection's own count (instant). With a filter: count the matches.
  const total = Object.keys(filter).length ? await coll.countDocuments(filter) : await coll.estimatedDocumentCount();
  const docs = await coll
    .find(filter, { projection: { firstName: 1, lastName: 1, email: 1, company: 1, segment: 1, annualSpend: 1, status: 1, loyaltyTier: 1, interests: 1, addresses: { $slice: 1 } } })
    .sort(SORTS[f.sort] || SORTS.spend)
    .skip(f.page * f.size)
    .limit(f.size)
    .toArray();
  return {
    total,
    rows: docs.map(({ addresses, ...d }) => ({ ...d, interests: d.interests || [], location: addresses?.[0] ? `${addresses[0].city}, ${addresses[0].country}` : null })),
  };
}

export async function dashboard(db) {
  // All customer statistics in ONE round trip with $facet
  const [stats] = await db.collection('customers').aggregate([
    {
      $facet: {
        kpi: [{
          $group: {
            _id: null,
            customers: { $sum: 1 },
            avgSpend: { $avg: '$annualSpend' },
            revenue: { $sum: { $sum: { $map: { input: { $filter: { input: { $ifNull: ['$orders', []] }, cond: { $in: ['$$this.status', ['paid', 'shipped']] } } }, in: '$$this.total' } } } },
          },
        }],
        segments: [{ $group: { _id: '$segment', n: { $sum: 1 } } }, { $sort: { n: -1 } }],
        countries: [
          { $project: { c: { $setUnion: [{ $ifNull: ['$addresses.country', []] }, []] } } },
          { $unwind: '$c' },
          { $group: { _id: '$c', n: { $sum: 1 } } },
          { $sort: { n: -1 } },
          { $limit: 8 },
        ],
        top: [{ $sort: { annualSpend: -1, _id: 1 } }, { $limit: 5 }, { $project: { firstName: 1, lastName: 1, company: 1, annualSpend: 1 } }],
      },
    },
  ]).toArray();
  const openTickets = await db.collection('interactions').countDocuments({ type: 'ticket', status: { $in: ['open', 'pending'] } });
  const recent = await activityFeed(db, { limit: 8 });
  const k = stats.kpi[0] || {};
  return {
    customers: k.customers || 0, avgSpend: Math.round(k.avgSpend || 0), revenue: Math.round((k.revenue || 0) * 100) / 100, openTickets,
    segments: stats.segments, countries: stats.countries, top: stats.top, recent,
  };
}

/** Latest interactions across all customers, with the customer's name ($lookup). */
export async function activityFeed(db, { type, status, limit = 50 } = {}) {
  return db.collection('interactions').aggregate([
    { $match: type ? (type === 'ticket' && status ? { type, status } : { type }) : {} },
    { $sort: { ts: -1 } },
    { $limit: limit },
    { $lookup: { from: 'customers', localField: 'customerId', foreignField: '_id', as: 'customer', pipeline: [{ $project: { _id: 0, firstName: 1, lastName: 1 } }] } },
    { $set: { customer: { $first: '$customer' } } },
  ]).toArray();
}

export async function addInterest(db, id, interest) {
  const r = await db.collection('customers').updateOne({ _id: id }, { $addToSet: { interests: interest } });
  return r.modifiedCount;
}

export async function deleteCustomer(db, id) {
  await db.collection('interactions').deleteMany({ customerId: id });
  const r = await db.collection('customers').deleteOne({ _id: id });
  return r.deletedCount;
}

export async function listLeads(db, { limit = 30 } = {}) {
  const coll = db.collection('leads');
  const total = await coll.estimatedDocumentCount();
  const rows = await coll.find({}).sort({ _id: -1 }).limit(limit).toArray();
  return { total, rows };
}

/** Latest orders across all customers: orders are embedded, so $unwind them. */
/**
 * Newest orders across all customers. Orders are embedded, so the app_order_date
 * index ({ 'orders.date': -1 }) lists customers by their newest order; reading
 * customers in that order and stopping once no later customer can still have a
 * newer matching order gives the exact newest N without unwinding every order.
 */
export async function listOrders(db, { status, limit = 50 } = {}) {
  const cursor = db.collection('customers')
    .find(status ? { 'orders.status': status } : {}, { projection: { firstName: 1, lastName: 1, orders: 1 } })
    .sort({ 'orders.date': -1 })
    .batchSize(200);
  const found = [];
  for await (const c of cursor) {
    const orders = c.orders || [];
    const newest = Math.max(...orders.map((o) => +o.date));
    // every customer after this one has orders no newer than `newest`
    if (found.length >= limit && newest < +found[limit - 1].date) break;
    for (const o of orders) {
      if (status && o.status !== status) continue;
      found.push({ orderId: o.orderId, date: o.date, status: o.status, total: o.total, items: o.items.length, customerId: c._id, customer: { firstName: c.firstName, lastName: c.lastName } });
    }
    found.sort((a, b) => b.date - a.date || b.orderId - a.orderId);
    found.length = Math.min(found.length, limit);
  }
  return { rows: found };
}

/** Order count and value per status: every order of every customer, so it is cached on large data. */
export async function orderTotals(db) {
  return db.collection('customers').aggregate([
    { $unwind: '$orders' },
    { $group: { _id: '$orders.status', n: { $sum: 1 }, total: { $sum: '$orders.total' } } },
    { $set: { total: { $round: ['$total', 0] } } },
    { $sort: { n: -1 } },
  ]).toArray();
}
