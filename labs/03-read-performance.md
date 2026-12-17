# Lab 3 — Read performance

**Time:** 15 minutes · **File:** `src/labs/lab3-read-performance.js`
(needs Lab 1's `findCustomerById`)

## The idea

Data that is **read together** should be **stored together**. The Customer
360 page needs everything about one customer:

- PostgreSQL either sends **one 8-table JOIN** (one round trip, but the
  one-to-many joins multiply the rows), or **one query per table** (eight round
  trips, plus code to put the results back together).
- MongoDB reads **one document** through **one index entry**.

## Step 1 — Watch the customer profile page

Open a few customers on either engine and keep an eye on the inspector.
PostgreSQL: 1 round trip, *N* rows for one customer (customers with several
addresses, phones and orders return hundreds). MongoDB: 1 round trip, 1
document.

## Step 3.1 — Explain

**Under the hood → Performance → Explain** shows *step 3.1 to do*. Implement
`explainFindCustomer`:

<details><summary>Solution</summary>

```js
export async function explainFindCustomer(db, id) {
  return db.collection('customers').find({ _id: id }).explain('executionStats');
}
```
</details>

- **PostgreSQL:** a tree of nested-loop joins with an index scan per table:
  six index lookups, each one in a different place on disk.
- **MongoDB:** an `_id` lookup (`EXPRESS_IDHACK` or `IDHACK`, depending on
  the version): 1 key examined, 1 document examined, 1 returned.

## Benchmark

**Run benchmark** (same page) reads 500 random customers one after another
through three approaches: PostgreSQL with one JOIN, PostgreSQL with one query
per table, and MongoDB with one document. Run it twice; the first run warms
the caches.

> **Read the numbers honestly.** Results depend on the machine, the data size
> and where each database runs. With both databases local, the single-document
> read is typically several times faster, and the gap grows with the number
> of related rows per customer. If MongoDB is on Atlas and PostgreSQL is on
> your laptop, network latency dominates and the comparison is not like for like.

## Step 3.2 — Read only what the screen needs

In the **Customers** list, click a row: a **quick view** opens with name,
email, segment, spend, the first address and the 3 latest orders. Implement
`findCustomerCard` with a projection and `$slice`:

<details><summary>Solution</summary>

```js
export async function findCustomerCard(db, id) {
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
}
```
</details>

The quick view tells you how many bytes MongoDB returned. PostgreSQL needs 3
queries for the same card.

## Discussion

- **One read, one place:** no join work, no row explosion, and no code to
  rebuild the object.
- **Modelling still matters.** The customer embeds the recent orders (the
  *subset pattern*). A customer with 100,000 orders would keep them in an
  `orders` collection and reference them. Design for your access patterns.
- **`$lookup` exists** for the cases where joining is right. The Dashboard's
  recent activity uses it to add customer names.

Next: [Lab 4 — Flexible schema](04-flexible-schema.md)
