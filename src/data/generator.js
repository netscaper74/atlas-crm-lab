// Deterministic fake-data generator for the CRM lab (no external deps).

// Bump when the shape of the sample data changes: the app reloads the sample
// data on its next start when the loaded data is from an older version.
export const DATA_MODEL = 3;

export function rng(seed = 42) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const r = {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    chance: (p) => next() < p,
    sample: (arr, n) => {
      const copy = [...arr];
      const out = [];
      while (out.length < n && copy.length) out.push(copy.splice(Math.floor(next() * copy.length), 1)[0]);
      return out;
    },
    // skewed toward small values
    skew: (min, max, power = 2.2) => min + Math.floor(Math.pow(next(), power) * (max - min + 1)),
  };
  return r;
}

const FIRST = ['Ayse', 'Mehmet', 'Elif', 'Can', 'Zeynep', 'Emre', 'Deniz', 'Selin', 'Burak', 'Ece', 'Fuat', 'Serkan', 'Leslie', 'Ron', 'April', 'Ben', 'Ann', 'Tom', 'Omar', 'Layla', 'Fatima', 'Yusuf', 'Hana', 'Sara', 'Lucas', 'Emma', 'Noah', 'Mia', 'Liam', 'Sofia', 'Jonas', 'Lea', 'Mateo', 'Chloe', 'Arjun', 'Priya'];
const LAST = ['Yilmaz', 'Kaya', 'Demir', 'Sahin', 'Celik', 'Sungur', 'Ozturk', 'Aydin', 'Arslan', 'Dogan', 'Knope', 'Swanson', 'Ludgate', 'Wyatt', 'Perkins', 'Haverford', 'Al Mansouri', 'Haddad', 'Nasser', 'Schmidt', 'Muller', 'Dubois', 'Martin', 'Garcia', 'Rossi', 'Jansen', 'Smith', 'Brown', 'Patel', 'Khan'];
const COMPANIES = ['Pawnee Parks', 'Very Good Building Co', 'Anatolia Logistics', 'Bosphorus Bank', 'Desert Rose Retail', 'Gulf Energy', 'Thames Analytics', 'Rhein Robotics', 'Seine Fashion', 'Iberia Foods', 'Tulip Telecom', 'Atlas Travel', 'Cappadocia Tours', 'Marmara Insurance', 'Aegean Shipping'];
const SEGMENTS = ['SMB', 'Mid-Market', 'Enterprise'];
export const CITIES = [
  { city: 'Istanbul', country: 'Turkey', cc: '+90' },
  { city: 'Ankara', country: 'Turkey', cc: '+90' },
  { city: 'Izmir', country: 'Turkey', cc: '+90' },
  { city: 'Dubai', country: 'United Arab Emirates', cc: '+971' },
  { city: 'Abu Dhabi', country: 'United Arab Emirates', cc: '+971' },
  { city: 'London', country: 'England', cc: '+44' },
  { city: 'Manchester', country: 'England', cc: '+44' },
  { city: 'Berlin', country: 'Germany', cc: '+49' },
  { city: 'Munich', country: 'Germany', cc: '+49' },
  { city: 'Paris', country: 'France', cc: '+33' },
  { city: 'Amsterdam', country: 'Netherlands', cc: '+31' },
  { city: 'Madrid', country: 'Spain', cc: '+34' },
  { city: 'New York', country: 'United States', cc: '+1' },
  { city: 'Riyadh', country: 'Saudi Arabia', cc: '+966' },
  { city: 'Doha', country: 'Qatar', cc: '+974' },
];
const STREETS = ['Istiklal Cd.', 'Bagdat Cd.', 'Sheikh Zayed Rd', 'Downtown Emma St', 'Baker St', 'Oxford St', 'Unter den Linden', 'Rue de Rivoli', 'Damrak', 'Gran Via', '5th Ave', 'Ataturk Blv.', 'Al Wasl Rd', 'Springs 7'];
export const INTERESTS = ['football', 'basketball', 'movies', 'swimming', 'cycling', 'running', 'travel', 'photography', 'cooking', 'gaming', 'music', 'reading', 'tennis', 'golf', 'yoga', 'chess', 'hiking', 'sailing', 'iot', 'ai'];
const PRODUCTS = [
  { sku: 'CRM-PRO', name: 'CRM Pro licence', price: 49 },
  { sku: 'CRM-ENT', name: 'CRM Enterprise licence', price: 129 },
  { sku: 'ADD-SMS', name: 'SMS add-on', price: 15 },
  { sku: 'ADD-AI', name: 'AI assistant add-on', price: 39 },
  { sku: 'SUP-PREM', name: 'Premium support', price: 299 },
  { sku: 'TRN-ONB', name: 'Onboarding training', price: 450 },
  { sku: 'INT-ERP', name: 'ERP connector', price: 199 },
  { sku: 'STO-100', name: 'Extra storage 100 GB', price: 25 },
];
const ORDER_STATUS = ['paid', 'paid', 'paid', 'shipped', 'refunded', 'pending'];

const day = 86400000;
const BASE = Date.UTC(2026, 11, 1);
const round2 = (n) => Math.round(n * 100) / 100;

function phone(r, cc) {
  return `${cc}${r.int(200, 999)}${r.int(1000000, 9999999)}`;
}

const FEMALE = new Set(['Ayse', 'Elif', 'Zeynep', 'Selin', 'Ece', 'Leslie', 'April', 'Ann', 'Layla', 'Fatima', 'Hana', 'Sara', 'Emma', 'Mia', 'Sofia', 'Lea', 'Chloe', 'Priya']);
const NEUTRAL = new Set(['Deniz']);
const OCCUPATIONS = ['Software Engineer', 'Product Manager', 'Data Analyst', 'IT Director', 'Sales Manager', 'Architect', 'Consultant', 'Finance Manager', 'Operations Lead', 'Founder'];
export const ACCOUNT_MANAGERS = ['Ece Yilmaz', 'Deniz Kaya', 'Omar Haddad', 'Emma Smith', 'Lucas Martin', 'Priya Patel'];
export const CUSTOMER_TAGS = ['Loyal', 'E-commerce', 'VIP', 'Newsletter', 'B2B', 'Early adopter', 'At risk'];
export const PREFERENCE_OPTIONS = {
  language: ['English', 'Turkish', 'Arabic', 'German', 'French', 'Spanish'],
  contactChannel: ['Email', 'Phone', 'SMS', 'WhatsApp'],
  favoriteCategory: ['Licences', 'Add-ons', 'Support', 'Training', 'Integrations', 'Storage'],
  notification: ['Instant', 'Daily digest', 'Weekly digest'],
};
export const loyaltyTier = (spend) => (spend >= 45000 ? 'Platinum' : spend >= 20000 ? 'Gold' : spend >= 5000 ? 'Silver' : 'Bronze');

/** A full customer object, exactly as the application works with it. */
export function makeCustomer(id, r = rng(id)) {
  const firstName = r.pick(FIRST);
  const lastName = r.pick(LAST);
  const company = r.pick(COMPANIES);
  const nAddr = r.int(1, 3);
  const addrTypes = r.sample(['work', 'home', 'billing'], nAddr);
  const addresses = addrTypes.map((type) => {
    const c = r.pick(CITIES);
    const phones = [];
    const nPhones = r.int(0, 2);
    for (let i = 0; i < nPhones; i++) phones.push({ type: i === 0 ? 'mobile' : 'landline', number: phone(r, c.cc) });
    return { type, street: `${r.pick(STREETS)} No:${r.int(1, 250)}`, city: c.city, country: c.country, phones };
  });
  const orders = [];
  const nOrders = r.skew(0, 8, 1.6);
  for (let i = 0; i < nOrders; i++) {
    const items = r.sample(PRODUCTS, r.int(1, 4)).map((p) => ({ sku: p.sku, name: p.name, qty: r.int(1, 10), price: p.price }));
    orders.push({
      orderId: id * 100 + i + 1,
      date: new Date(BASE - r.int(1, 900) * day),
      status: r.pick(ORDER_STATUS),
      total: round2(items.reduce((s, it) => s + it.qty * it.price, 0)),
      items,
    });
  }
  orders.sort((a, b) => b.date - a.date);
  const email = `${firstName}.${lastName}.${id}@${company.toLowerCase().replace(/[^a-z]+/g, '')}.example`.toLowerCase().replace(/\s+/g, '');
  const segment = r.pick(SEGMENTS);
  const dob = new Date(Date.UTC(r.int(1955, 2003), r.int(0, 11), r.int(1, 28)));
  const annualSpend = r.skew(500, 60000, 2.5);
  const createdAt = new Date(BASE - r.int(30, 2000) * day);
  const interests = r.sample(INTERESTS, r.int(0, 5));
  // profile fields drawn last, so the fields above keep the same values
  const tier = loyaltyTier(annualSpend);
  const tags = r.sample(CUSTOMER_TAGS.filter((t) => t !== 'VIP'), r.int(0, 2));
  if (tier === 'Platinum') tags.push('VIP');
  return {
    _id: id,
    firstName,
    lastName,
    email,
    company,
    segment,
    status: r.chance(0.9) ? 'active' : 'inactive',
    customerType: r.chance(0.6) ? 'Individual' : 'Corporate',
    loyaltyTier: tier,
    loyaltyPoints: Math.round(annualSpend / 20) + r.int(0, 200),
    gender: NEUTRAL.has(firstName) ? 'Not specified' : FEMALE.has(firstName) ? 'Female' : 'Male',
    occupation: r.pick(OCCUPATIONS),
    accountManager: r.pick(ACCOUNT_MANAGERS),
    tags,
    dob,
    annualSpend,
    createdAt,
    preferences: {
      language: r.pick(PREFERENCE_OPTIONS.language),
      contactChannel: r.pick(PREFERENCE_OPTIONS.contactChannel),
      marketingConsent: r.chance(0.6),
      smsConsent: r.chance(0.4),
      favoriteCategory: r.pick(PREFERENCE_OPTIONS.favoriteCategory),
      notification: r.pick(PREFERENCE_OPTIONS.notification),
    },
    addresses,
    interests,
    orders,
  };
}

// ---------------- Interactions (polymorphic) ----------------
const AGENTS = ['deniz.k', 'selin.a', 'omar.h', 'emma.s', 'lucas.m', 'priya.p'];
const CAMPAIGNS = ['Spring Launch', 'Webinar: Document Model', 'Renewal Q4', 'AI add-on promo', 'Black Friday'];
const PAGES = ['/pricing', '/features', '/docs/getting-started', '/blog/document-model', '/contact', '/integrations', '/security'];
const TAGS = ['billing', 'login', 'performance', 'integration', 'bug', 'feature-request', 'onboarding'];

export const INTERACTION_TYPES = ['call', 'email', 'meeting', 'ticket', 'webVisit'];

export function makeInteraction(id, customerId, r, type = r.pick(INTERACTION_TYPES)) {
  const base = { _id: id, customerId, type, ts: new Date(BASE - r.int(0, 400) * day - r.int(0, 86399) * 1000) };
  switch (type) {
    case 'call':
      return { ...base, agent: r.pick(AGENTS), direction: r.pick(['inbound', 'outbound']), durationSec: r.skew(20, 3600, 1.8), outcome: r.pick(['resolved', 'callback', 'voicemail', 'sale', 'no-answer']) };
    case 'email':
      return { ...base, campaign: r.pick(CAMPAIGNS), subject: `${r.pick(['Your', 'New', 'Important:'])} ${r.pick(['invoice', 'offer', 'update', 'renewal'])}`, opened: r.chance(0.55), clicks: r.int(0, 4) };
    case 'meeting':
      return { ...base, agent: r.pick(AGENTS), location: r.pick(['Zoom', 'Teams', 'Customer office', 'Our office']), attendees: r.sample(['CTO', 'CFO', 'Head of Sales', 'Developer', 'Procurement'], r.int(1, 3)), agenda: r.pick(['QBR', 'Demo', 'Renewal', 'Architecture review']) };
    case 'ticket':
      return { ...base, priority: r.pick(['low', 'medium', 'high', 'critical']), status: r.pick(['open', 'pending', 'closed', 'closed']), slaHours: r.pick([4, 8, 24, 72]), tags: r.sample(TAGS, r.int(1, 3)) };
    case 'webVisit':
      return { ...base, device: r.pick(['desktop', 'mobile', 'tablet']), referrer: r.pick(['google', 'linkedin', 'newsletter', 'direct']), pages: r.sample(PAGES, r.int(1, 5)), sessionSec: r.int(10, 1800) };
    default:
      return base;
  }
}

// ---------------- Leads (Lab 2: schema iteration) ----------------
const TITLES = ['CTO', 'Head of Data', 'IT Manager', 'Developer', 'Architect', 'CIO', 'Procurement Lead'];

/** A lead as each application version models it. */
export function makeLead(id, version, r = rng(id * 7)) {
  const lead = { _id: id, name: `${r.pick(FIRST)} ${r.pick(LAST)}`, company: r.pick(COMPANIES) };
  if (version >= 2) {
    lead.title = r.pick(TITLES);
    lead.contactDate = new Date(BASE - r.int(0, 60) * day);
  }
  if (version >= 3) {
    const c = r.pick(CITIES);
    lead.phones = r.sample(['work', 'mobile', 'home'], r.int(0, 2)).map((type) => ({ type, number: phone(r, c.cc) }));
  }
  return lead;
}

/** JSON coming back from the browser has dates as strings: restore them. */
export function reviveDates(obj) {
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
  if (Array.isArray(obj)) return obj.map(reviveDates);
  if (obj && typeof obj === 'object' && !(obj instanceof Date)) {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = typeof v === 'string' && iso.test(v) ? new Date(v) : reviveDates(v);
    return out;
  }
  return obj;
}
