// Every lab step: what to write, where it shows up in the CRM, and how to
// pull its "before" (starter) and "after" (solution) code for the Setup panel.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

export const LABS = [
  {
    id: 1, title: 'Direct object mapping', file: 'lab1-object-mapping.js',
    intro: 'The customer object your code holds is stored as it is: one document instead of eight tables. Then change parts of it in place.',
  },
  {
    id: 2, title: 'Faster iteration', file: 'lab2-iteration.js',
    intro: 'Ship lead v2 and v3 from the Leads page. PostgreSQL needs migrations and code changes for each release; your MongoDB code is written once.',
  },
  {
    id: 3, title: 'Read performance', file: 'lab3-read-performance.js',
    intro: 'The Customer 360 page reads one document instead of joining eight tables. Read only what a screen needs with projections.',
  },
  {
    id: 4, title: 'Flexible schema', file: 'lab4-schema-on-read.js',
    intro: 'Calls, emails, meetings, tickets and web visits have different attributes. Keep them in one collection, add new types without DDL, and validate what matters.',
  },
  {
    id: 5, title: 'Indexing documents', file: 'lab5-indexes.js',
    intro: 'The customer filters run the queries you write here. Index arrays, sub-documents and nested arrays, and watch COLLSCAN become IXSCAN.',
  },
];

export const STEPS = {
  '1.1': { lab: 1, fn: 'saveCustomer', title: 'Save the customer object', try: '#/customers/new', tryLabel: 'New customer',
    detail: 'Insert the whole customer object into "customers". In PostgreSQL the same save is a transaction with one INSERT per row across 8 tables.' },
  '1.2': { lab: 1, fn: 'findCustomerById', title: 'Read it back by _id', try: '#/customers/:sample', tryLabel: 'Open a customer',
    detail: 'findOne by _id. Every customer page uses it. Open the query inspector to see the 8-table JOIN PostgreSQL runs for the same page.' },
  '1.3': { lab: 1, fn: 'updateProfile', title: 'Edit the profile with $set', try: '#/customers/:sample', tryLabel: 'Edit a profile',
    detail: 'Change only the fields that changed. Use "Edit" on a customer profile, or flip a switch in its Preferences card: that sends a nested path such as preferences.smsConsent.' },
  '1.4': { lab: 1, fn: 'addAddress', title: 'Add an address with $push', try: '#/customers/:sample', tryLabel: 'Add an address',
    detail: 'Append to the addresses array. PostgreSQL needs a lookup for the next position and an INSERT per address and phone.' },
  '1.5': { lab: 1, fn: 'addPhone', title: 'Add a phone to the address in a city', try: '#/customers/:sample', tryLabel: 'Add a phone',
    detail: 'The deck\'s "add a phone where the address city is London": match the element in the filter and push through the positional $ operator.' },
  '1.6': { lab: 1, fn: 'removeInterest', title: 'Remove an interest with $pull', try: '#/customers/:sample', tryLabel: 'Remove an interest',
    detail: 'Click × on an interest chip. $pull removes matching elements from the array.' },

  '2.1': { lab: 2, fn: 'saveLead', title: 'Save a lead (any version)', try: '#/leads', tryLabel: 'Leads',
    detail: 'insertOne. Then deploy v2 and v3 on the Leads page and save again without touching this code.' },
  '2.2': { lab: 2, fn: 'findLeadById', title: 'Fetch a lead', try: '#/leads', tryLabel: 'Open a lead',
    detail: 'findOne by _id. After v3, open lead #1: PostgreSQL\'s inner join loses it until the 3.1 hotfix.' },
  '2.3': { lab: 2, fn: 'countLeadsBySchemaVersion', title: 'Count leads per schema version', try: '#/leads', tryLabel: 'Leads',
    detail: '$group on { $ifNull: ["$schemaVersion", 1] }. The Leads page shows v1, v2 and v3 leads living side by side.' },

  '3.1': { lab: 3, fn: 'explainFindCustomer', title: 'Explain the Customer 360 lookup', try: '#/database/performance', tryLabel: 'Performance',
    detail: "find({ _id }).explain('executionStats'): 1 key, 1 document. Compare it with PostgreSQL's nested-loop plan." },
  '3.2': { lab: 3, fn: 'findCustomerCard', title: 'Quick view with a projection', try: '#/customers', tryLabel: 'Customers',
    detail: 'Click a row in the customer list. The quick view reads only the fields it shows, plus $slice on addresses and orders.' },

  '4.1': { lab: 4, fn: 'getTimeline', title: 'Customer timeline (all types)', try: '#/customers/:sample', tryLabel: 'Timeline',
    detail: 'find({ customerId }).sort({ ts: -1 }). PostgreSQL needs an 8-table UNION ALL padded with NULLs.' },
  '4.2': { lab: 4, fn: 'insertInteraction', title: 'Log any interaction type', try: '#/customers/:sample', tryLabel: 'Log activity',
    detail: 'insertOne. Log a WhatsApp message: a type PostgreSQL has no table for.' },
  '4.3': { lab: 4, fn: 'findLongCalls', title: 'Query type-specific fields', try: '#/activity?long=1', tryLabel: 'Long calls',
    detail: 'type: "call" and durationSec ≥ N, longest first. Used by the "Long calls" filter on the Activity page.' },
  '4.4': { lab: 4, fn: 'applyInteractionValidator', title: 'Bonus: JSON Schema validation', try: '#/database/schema', tryLabel: 'Schema',
    detail: 'Require customerId, type and ts only. Broken documents are rejected; new types still work.' },

  '5.1': { lab: 5, scenario: 'byInterest', title: 'Multikey index (array of strings)', try: '#/customers?interest=football', tryLabel: 'Football fans',
    detail: 'Filter: interests contains a value. Index { interests: 1 }. Used by the Interest filter.' },
  '5.2': { lab: 5, scenario: 'workAddressInCity', title: 'Compound multikey + $elemMatch', try: '#/customers?city=Dubai&type=work', tryLabel: 'Work address in Dubai',
    detail: 'City and address type must match the same array element. Used by the City + Address type filters.' },
  '5.3': { lab: 5, scenario: 'callerId', title: 'Index a nested array', try: '#/customers?phone=:samplePhone', tryLabel: 'Caller ID',
    detail: 'addresses.phones.number goes through two arrays. Type a phone number in the search box to look up the caller.' },
  '5.4': { lab: 5, scenario: 'bigSpendersInCountry', title: 'Compound index (ESR)', try: '#/customers?country=United%20Arab%20Emirates&minSpend=40000', tryLabel: 'UAE big spenders',
    detail: 'Equality on country, range and sort on annualSpend. Used by the Country + Min spend filters.' },
  '5.5': { lab: 5, scenario: 'timeline', title: 'Equality + sort index', try: '#/database/indexes', tryLabel: 'Indexes',
    detail: '{ customerId: 1, ts: -1 } serves every customer timeline, whatever the interaction type.' },
  '5.6': { lab: 5, scenario: 'longCalls', title: 'Bonus: partial index', try: '#/database/indexes', tryLabel: 'Indexes',
    detail: 'Index durationSec only on call documents with partialFilterExpression.' },
};

// ---------------------------------------------------------------- code
function read(dir, file) {
  try { return fs.readFileSync(path.join(ROOT, 'src', dir, file), 'utf8'); } catch { return ''; }
}

/** Extracts one exported function (with its JSDoc) or one Lab 5 scenario block. */
export function extract(text, step) {
  const s = STEPS[step];
  const lines = text.split('\n');
  let start;
  let end;
  if (s.fn) {
    start = lines.findIndex((l) => new RegExp(`^export async function ${s.fn}\\(`).test(l));
    if (start < 0) return null;
    end = lines.findIndex((l, i) => i > start && l === '}');
    while (start > 0 && /^\s*(\/\*\*|\*|\*\/)/.test(lines[start - 1])) start--;
  } else {
    start = lines.findIndex((l) => new RegExp(`^  ${s.scenario}: \\{`).test(l));
    if (start < 0) return null;
    end = lines.findIndex((l, i) => i > start && l === '  },');
    while (start > 0 && /^\s*\/\//.test(lines[start - 1])) start--;
  }
  return lines.slice(start, end + 1).join('\n');
}

export function stepCode(step, labDir) {
  const s = STEPS[step];
  const file = LABS.find((l) => l.id === s.lab).file;
  return {
    file: `${labDir}/${file}`,
    before: extract(read('starter', file), step),
    yours: extract(read(labDir.replace(/^src\//, ''), file), step),
    after: extract(read('solutions', file), step),
  };
}

// ---------------------------------------------------------------- previews
// One-line summary shown under the step title, and the sample call whose
// MongoDB commands are shown as "Generated query" in Before / after.
import { makeCustomer } from './data/generator.js';

// customer #4382 of the sample data: the previews use its real city, interest and phone
const CID = 4382;
const C = makeCustomer(CID);
const CITY = C.addresses[C.addresses.length - 1].city;
const INTEREST = C.interests[C.interests.length - 1] || 'football';
const PHONE = C.addresses.flatMap((a) => a.phones)[0]?.number || '+971501234567';
const d = (iso) => new Date(iso);
const sampleCustomer = () => ({
  _id: 990001, firstName: 'Elif', lastName: 'Demir', email: 'elif.demir@bosphorusbank.example', company: 'Bosphorus Bank',
  segment: 'Enterprise', status: 'active', customerType: 'Corporate', loyaltyTier: 'Gold', loyaltyPoints: 2100,
  gender: 'Female', occupation: 'IT Director', accountManager: 'Ece Yilmaz', tags: ['VIP', 'B2B'],
  dob: d('1988-03-14T00:00:00Z'), annualSpend: 42000, createdAt: d('2026-12-17T09:00:00Z'),
  preferences: { language: 'Turkish', contactChannel: 'Email', marketingConsent: true, smsConsent: false, favoriteCategory: 'Licences', notification: 'Instant' },
  addresses: [{ type: 'work', street: 'Bagdat Cd. No:12', city: 'Istanbul', country: 'Turkey', phones: [{ type: 'mobile', number: '+905321234567' }] }],
  interests: ['football', 'sailing'],
  orders: [{ orderId: 99000101, date: d('2026-12-01T10:00:00Z'), status: 'paid', total: 98, items: [{ sku: 'CRM-PRO', name: 'CRM Pro licence', qty: 2, price: 49 }] }],
});

export function sampleLead(v) {
  const lead = { _id: 900001, name: 'Deniz Kaya', company: 'Atlas Travel' };
  if (v >= 2) Object.assign(lead, { title: 'CTO', contactDate: d('2026-12-01T00:00:00Z') });
  if (v >= 3) lead.phones = [{ type: 'work', number: '+902121234567' }];
  if (v >= 2) lead.schemaVersion = v;
  return lead;
}
export const SAMPLE = { CID, CITY, INTEREST, PHONE };

export const PREVIEW = {
  '1.1': { summary: 'insertOne with the whole object: profile, addresses with their phones, interests and orders in one document.',
    call: 'saveCustomer(customer: #990001 Elif Demir)', args: () => [sampleCustomer()] },
  '1.2': { summary: 'findOne by _id: one index lookup returns the whole customer.',
    call: `findCustomerById(id: ${CID})`, args: () => [CID] },
  '1.3': { summary: "updateOne with $set: only the fields that changed are sent, including nested ones such as 'preferences.smsConsent'.",
    call: `updateProfile(id: ${CID}, changes: { segment: Enterprise, preferences.smsConsent: true })`, args: () => [CID, { segment: 'Enterprise', 'preferences.smsConsent': true }] },
  '1.4': { summary: 'updateOne with $push: append a sub-document to the addresses array.',
    call: `addAddress(id: ${CID}, address: work, London)`, args: () => [CID, { type: 'work', street: '16 Hatfields', city: 'London', country: 'England', phones: [] }] },
  '1.5': { summary: "updateOne that matches 'addresses.city', then $push into 'addresses.$.phones' (the positional operator).",
    call: `addPhone(id: ${CID}, city: ${CITY}, phone: mobile +33612345678)`, args: () => [CID, CITY, { type: 'mobile', number: '+33612345678' }] },
  '1.6': { summary: 'updateOne with $pull: remove a value from the interests array.',
    call: `removeInterest(id: ${CID}, interest: ${INTEREST})`, args: () => [CID, INTEREST] },
  '2.1': { summary: 'insertOne: v1, v2 and v3 leads go into the same collection with the same code.',
    // the lead has the fields of the application version that is released right now
    call: (v) => `saveLead(lead: #900001, version ${v})`, args: (v) => [sampleLead(v)] },
  '2.2': { summary: 'findOne by _id: each lead comes back with exactly the fields it was saved with.',
    call: 'findLeadById(id: 1)', args: () => [1] },
  '2.3': { summary: "aggregate: $group on { $ifNull: ['$schemaVersion', 1] } with $sum, then $sort by _id.",
    call: 'countLeadsBySchemaVersion()', args: () => [] },
  '3.1': { summary: "find({ _id }).explain('executionStats'): 1 key examined, 1 document examined.",
    call: `explainFindCustomer(id: ${CID})`, args: () => [CID] },
  '3.2': { summary: 'findOne with a projection: five fields, addresses with $slice: 1, orders with $slice: 3.',
    call: `findCustomerCard(id: ${CID})`, args: () => [CID] },
  '4.1': { summary: 'find({ customerId }).sort({ ts: -1 }).limit(50): every interaction type from one collection.',
    call: `getTimeline(customerId: ${CID})`, args: () => [CID] },
  '4.2': { summary: 'insertOne: any type with any attributes, including a brand-new whatsapp type.',
    call: `insertInteraction(interaction: whatsapp for #${CID})`,
    args: () => [{ _id: 10000001, customerId: CID, type: 'whatsapp', ts: d('2026-12-17T09:30:00Z'), direction: 'inbound', message: 'Can I upgrade to Enterprise mid-year?', mediaType: 'text', read: false }] },
  '4.3': { summary: "find type 'call' with durationSec $gte, sort durationSec descending, limit 20.",
    call: 'findLongCalls(minSec: 3000)', args: () => [3000] },
  '4.4': { summary: 'collMod with $jsonSchema: customerId, type and ts are required; everything else stays open.',
    call: 'applyInteractionValidator()', args: () => [] },
  '5.1': { summary: 'filter { interests: value } with index { interests: 1 }: a multikey index, one key per array element.',
    call: 'byInterest(interest: football)', params: { interest: 'football' }, collection: 'customers' },
  '5.2': { summary: "$elemMatch on city and type, index { 'addresses.city': 1, 'addresses.type': 1 }.",
    call: 'workAddressInCity(city: Dubai, type: work)', params: { city: 'Dubai', type: 'work' }, collection: 'customers' },
  '5.3': { summary: "filter and index on 'addresses.phones.number': dot notation goes through both arrays.",
    call: `callerId(number: ${PHONE})`, params: { number: PHONE }, collection: 'customers' },
  '5.4': { summary: "equality on 'addresses.country', range and sort on annualSpend: index { 'addresses.country': 1, annualSpend: -1 }.",
    call: 'bigSpendersInCountry(country: United Arab Emirates, minSpend: 40000)', params: { country: 'United Arab Emirates', minSpend: 40000 }, collection: 'customers' },
  '5.5': { summary: 'filter { customerId }, sort { ts: -1 }: index { customerId: 1, ts: -1 } serves every timeline.',
    call: `timeline(customerId: ${CID})`, params: { customerId: CID }, collection: 'interactions' },
  '5.6': { summary: "filter type 'call' and durationSec $gte: index { durationSec: -1 } with partialFilterExpression { type: 'call' }.",
    call: 'longCalls(minSec: 3000)', params: { minSec: 3000 }, collection: 'interactions' },
};
