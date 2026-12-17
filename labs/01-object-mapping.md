# Lab 1 — Direct object mapping

**Time:** 25 minutes · **File:** `src/labs/lab1-object-mapping.js` · **Header:** MongoDB

## The idea

The CRM works with one customer object:

```js
{
  _id: 20001, firstName: 'Serkan', lastName: 'Sungur', email: '…', company: '…',
  segment: 'Mid-Market', dob: Date, annualSpend: 48934, createdAt: Date,
  addresses: [ { type: 'work', street: '…', city: 'Dubai', country: 'United Arab Emirates',
                 phones: [ { type: 'mobile', number: '+971…' } ] } ],
  interests: [ 'football', 'movies' ],
  orders: [ { orderId: 2000101, date: Date, status: 'paid', total: 550,
              items: [ { sku: 'CRM-PRO', name: 'CRM Pro licence', qty: 10, price: 49 } ] } ]
}
```

PostgreSQL splits it into `customers`, `addresses`, `phones`,
`customer_interests`, `orders` and `order_items` (`src/sql/schema.sql`).
Saving takes a transaction and one INSERT per row; reading takes a JOIN and
code that rebuilds the object (`src/sql/customerDal.js`). In MongoDB the
object **is** the record.

## Step 1.1 — Create a customer

1. Header: **MongoDB**. **Customers → New customer → Fill with sample data →
   Create customer**.
2. PostgreSQL saves it in one transaction with a statement per row; MongoDB
   shows *step 1.1 is still to do*. Implement `saveCustomer`:

<details><summary>Solution</summary>

```js
export async function saveCustomer(db, customer) {
  const result = await db.collection('customers').insertOne(customer);
  return result.insertedId;
}
```
</details>

3. Save the file and create another customer. MongoDB: **1 command** carrying
   the whole object. Compare the two statement lists in the inspector
   (**Show statements**). The app then opens the new customer, which needs
   step 1.2.

## Step 1.2 — Open a customer

1. The customer page says *Your turn: step 1.2*. (Any customer: **Customers**,
   click a row, **Open full profile**.) Implement `findCustomerById`.

<details><summary>Solution</summary>

```js
export async function findCustomerById(db, id) {
  return db.collection('customers').findOne({ _id: id });
}
```
</details>

2. Save, then click **Try again**. The customer profile page renders.
3. **Show statements** in the inspector:
   - MongoDB: one `find` by `_id` returning 1 document.
   - PostgreSQL: an 8-table `LEFT JOIN` returning dozens of rows for one
     customer. Each one-to-many relationship multiplies the rows.

## Steps 1.3–1.6 — Change part of the document in place

You don't read and rewrite the whole document to change part of it. Update
operators change it in place on the server, atomically.

| Step | In the CRM (customer profile page) | Operator |
|---|---|---|
| 1.3 `updateProfile` | **Edit profile**, change segment and annual spend | `$set` |
| 1.4 `addAddress` | **Add an address** | `$push` |
| 1.5 `addPhone` | **Add phone** under an address (the deck's "add a phone where the city is London") | `$push` with the positional `$` |
| 1.6 `removeInterest` | × on an interest chip | `$pull` |

Try each one first so you see the yellow box, then implement it:

<details><summary>Solutions</summary>

```js
export async function updateProfile(db, id, changes) {
  const r = await db.collection('customers').updateOne({ _id: id }, { $set: changes });
  return r.modifiedCount;
}

export async function addAddress(db, id, address) {
  const r = await db.collection('customers').updateOne({ _id: id }, { $push: { addresses: address } });
  return r.modifiedCount;
}

export async function addPhone(db, id, city, phone) {
  const r = await db.collection('customers').updateOne(
    { _id: id, 'addresses.city': city },            // finds the address element…
    { $push: { 'addresses.$.phones': phone } }     // …and $ points at it
  );
  return r.modifiedCount;
}

export async function removeInterest(db, id, interest) {
  const r = await db.collection('customers').updateOne({ _id: id }, { $pull: { interests: interest } });
  return r.modifiedCount;
}
```
</details>

After each change, compare the two engines in the inspector:

- **Add an address**: PostgreSQL first looks up the next position, then
  inserts the address, then inserts the phone. MongoDB sends one `update`.
- **Add phone**: PostgreSQL looks up the address id by city, then the next
  phone position, then inserts. MongoDB matches the array element and pushes
  into it in one command.
- **Delete** (top right of a customer): PostgreSQL deletes from 14 tables,
  children first. MongoDB deletes the customer document and its
  interactions.

## Discussion

- **No mapping layer.** The document maps directly to the object in Java,
  C#, Node, Python or Go, so you don't need an ORM to translate.
- **Atomic by default.** A single-document write is always atomic, and the
  whole customer is one document. The relational save needs a
  multi-statement transaction.
- **Rich updates.** `$set`, `$push`, `$pull`, `$addToSet`, the positional `$`
  and `arrayFilters` change exactly what changed: no read-modify-write cycle.

Next: [Lab 2 — Faster iteration](02-faster-iteration.md)
