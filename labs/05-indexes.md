# Lab 5 — Indexing rich documents

**Time:** 25 minutes · **File:** `src/labs/lab5-indexes.js` · **Screens:** Customers, Under the hood → Indexes

## The idea

A common objection is that nested data can't be indexed or queried well.
MongoDB indexes **inside arrays** (multikey), **across fields** (compound),
**through arrays inside arrays** (dot notation), and **only part of a
collection** (partial). You can have up to 64 indexes per collection.

The CRM already runs these queries. With **MongoDB** selected:

| Scenario | Where the CRM uses it |
|---|---|
| 5.1 interest | Customers → Interest filter |
| 5.2 city + address type | Customers → City and Address type filters |
| 5.3 phone number | The search box: type a phone number (caller ID) |
| 5.4 country + spend | Customers → Country and Spends more than filters |
| 5.5 timeline | Every customer profile activity list |
| 5.6 long calls | Activity → Find long calls |

Until you write a scenario's **filter**, the filter that uses it shows *Your
turn: step 5.x*. Then, for each scenario, on **Under the hood → Indexes**:

1. **Run query** to see the plan before your index:
   - red `COLLSCAN`: no index helps, every document is examined (5.1, 5.2,
     5.3, 5.6);
   - amber: an index the CRM already has is used, but badly. In 5.4 the
     plain `annualSpend` index walks every big spender in every country; in
     5.5 the `customerId` index finds the documents, then a `SORT` stage
     sorts them in memory.
2. Write the **index** in the file and **Create index** (named `lab5_<scenario>`).
3. **Run query** again: a green `IXSCAN`, with documents examined about
   equal to documents returned and no `SORT` stage.

The collections start with the indexes the CRM screens need, as the
PostgreSQL tables do (`src/db/appIndexes.js`): list sorting, the activity
feed, the orders list and `interactions.customerId`. With a large data set
(see the README, "A million customers") the difference is dramatic: a
filter that reads a million documents takes a second or more, the indexed
one a few milliseconds.

Each card also shows the **PostgreSQL equivalent**, which already has its
indexes, with its row count and time. Look at how many joins each one
needs.

---

## 5.1 Multikey index on an array of strings

*Customers interested in football.* Document: `{ interests: ['football', 'movies'] }`

A query on an array field matches if **any element** matches. An index on an
array field automatically becomes **multikey**: one index key per element.

<details><summary>Solution</summary>

```js
byInterest: {
  filter: ({ interest }) => ({ interests: interest }),
  sort: null,
  index: { interests: 1 },
},
```
</details>

## 5.2 Compound multikey index + `$elemMatch`

*Customers with a **work** address in **Dubai**.* (A scenario from the deck.)

`{ 'addresses.city': 'Dubai', 'addresses.type': 'work' }` would also match a
customer with a *home* address in Dubai and a *work* address in London.
`$elemMatch` requires **one** array element to satisfy both conditions.

<details><summary>Solution</summary>

```js
workAddressInCity: {
  filter: ({ city, type }) => ({ addresses: { $elemMatch: { city, type } } }),
  sort: null,
  index: { 'addresses.city': 1, 'addresses.type': 1 },
},
```
</details>

Try it: temporarily change the filter to the version without `$elemMatch`
and compare *documents returned*.

## 5.3 Index on a nested array (an array inside an array)

*Caller ID: which customer owns this phone number?* Phones live inside
addresses: `{ addresses: [ { phones: [ { number } ] } ] }`.

Dot notation walks through both arrays, for queries and for indexes.

<details><summary>Solution</summary>

```js
callerId: {
  filter: ({ number }) => ({ 'addresses.phones.number': number }),
  sort: null,
  index: { 'addresses.phones.number': 1 },
},
```
</details>

PostgreSQL needs `phones ⋈ addresses ⋈ customers`. MongoDB examines one
index key and one document.

## 5.4 Compound index — Equality, Sort, Range (ESR)

*Customers with an address in the UAE spending more than 40,000, biggest
first.* (The deck's "annual_spend + UAE address" scenario.)

Rule of thumb for compound key order: **E**quality fields first, then
**S**ort, then **R**ange. Here the sort and the range are the same field.

<details><summary>Solution</summary>

```js
bigSpendersInCountry: {
  filter: ({ country, minSpend }) => ({ 'addresses.country': country, annualSpend: { $gt: minSpend } }),
  sort: { annualSpend: -1 },
  index: { 'addresses.country': 1, annualSpend: -1 },
},
```
</details>

Before the index, the plan includes an in-memory `SORT`. After it, the
results come out of the index already sorted, with no `SORT` stage.

Try it: create `{ annualSpend: -1, 'addresses.country': 1 }` instead and
compare keys examined.

## 5.5 Equality + sort: the timeline

*All interactions of one customer, newest first* (Lab 4's timeline).

<details><summary>Solution</summary>

```js
timeline: {
  filter: ({ customerId }) => ({ customerId }),
  sort: { ts: -1 },
  index: { customerId: 1, ts: -1 },
},
```
</details>

One index serves all interaction types. The relational version needs an
index on each of the 5 type tables and still merges and sorts the branches
of the UNION.

## 5.6 (bonus) Partial index on a polymorphic collection

*Calls longer than 3,000 seconds, longest first.* Only call documents have
`durationSec`, so index **only the calls**.

<details><summary>Solution</summary>

```js
longCalls: {
  filter: ({ minSec }) => ({ type: 'call', durationSec: { $gte: minSec } }),
  sort: { durationSec: -1 },
  index: { durationSec: -1 },
  indexOptions: { partialFilterExpression: { type: 'call' } },
},
```
</details>

The query must include `type: 'call'` so the planner knows the partial index
covers it. The index is smaller and cheaper to maintain than indexing every
interaction.

---

## Wrap-up

| Capability | Shown in |
|---|---|
| Multikey (array) indexes | 5.1, 5.2, 5.3 |
| Compound indexes, ESR, index-backed sort | 5.2, 5.4, 5.5 |
| Matching inside one array element | 5.2 (`$elemMatch`) |
| Indexes through nested arrays | 5.3 |
| Partial indexes for polymorphic data | 5.6 |

Other index types worth mentioning: unique, TTL, wildcard, geospatial
(`2dsphere`), text, plus **Atlas Search** and **Atlas Vector Search**. That
is a good bridge to the Atlas Search workshop.

### Recap of the whole lab

1. **Object mapping:** store the object you already have.
2. **Iteration:** ship v2 and v3 without migrations or DAL rewrites.
3. **Read performance:** data read together is stored together, so one read
   instead of a JOIN.
4. **Flexible schema:** different shapes in one collection, with validation
   where you want it.
5. **Indexing:** arrays, sub-documents and nested arrays are all indexable.
