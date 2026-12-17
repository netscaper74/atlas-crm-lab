# Lab 4 — Flexible schema (polymorphism, "schema on read")

**Time:** 20 minutes · **File:** `src/labs/lab4-schema-on-read.js`

## The idea

A CRM records many **kinds** of interactions. They share
`{ _id, customerId, type, ts }`, but each has its own attributes:

| type | own attributes |
|---|---|
| `call` | agent, direction, durationSec, outcome |
| `email` | campaign, subject, opened, clicks |
| `meeting` | agent, location, agenda, **attendees[ ]** |
| `ticket` | priority, status, slaHours, **tags[ ]** |
| `webVisit` | device, referrer, sessionSec, **pages[ ]** |

The relational design is one table per type plus a child table for each
list, **8 tables**, and the customer timeline is a 30-line `UNION ALL` that
pads every branch with NULLs. In MongoDB they all share **one collection**.

## Step 4.1 — The customer timeline

Header **MongoDB**, open a customer: the **Timeline** card shows *step 4.1
to do*. Implement `getTimeline`:

<details><summary>Solution</summary>

```js
export async function getTimeline(db, customerId) {
  return db.collection('interactions').find({ customerId }).sort({ ts: -1 }).limit(50).toArray();
}
```
</details>

On **PostgreSQL**, the same card tells you what share of the returned cells
were NULL padding (usually around 70%). **Show statements** shows the UNION.

## Step 4.2 — Log any activity, including a brand-new type

Implement `insertInteraction`:

<details><summary>Solution</summary>

```js
export async function insertInteraction(db, interaction) {
  const result = await db.collection('interactions').insertOne(interaction);
  return result.insertedId;
}
```
</details>

On a customer page, use **Log activity**:

1. Log a **Call** or a **Meeting**. Both engines store it. PostgreSQL
   routes it to the right table and writes child rows for attendees and tags.
2. Log a **WhatsApp** message. The product launched it today.
   - **PostgreSQL:** `relation "whatsapp_messages" does not exist`. It needs a
     new table, new INSERT code and a new UNION branch: a release.
   - **MongoDB:** stored, and it shows up in the timeline straight away.

**Under the hood → Schema** lists the fields found for each type, including
WhatsApp now.

## Step 4.3 — Query type-specific attributes

**Activity → Find long calls** (calls of at least N seconds). Implement
`findLongCalls`:

<details><summary>Solution</summary>

```js
export async function findLongCalls(db, minSec) {
  return db.collection('interactions')
    .find({ type: 'call', durationSec: { $gte: minSec } })
    .sort({ durationSec: -1 })
    .limit(20)
    .toArray();
}
```
</details>

## Step 4.4 (bonus) — Flexibility *with* governance

On **Under the hood → Schema**, click **Insert a broken document** (no `ts`,
`customerId` as text). PostgreSQL rejects it; MongoDB, with no rules yet,
stores it.

Implement `applyInteractionValidator`. Require only the **common** fields, so
every type can still carry its own:

<details><summary>Solution</summary>

```js
export async function applyInteractionValidator(db) {
  return db.command({
    collMod: 'interactions',
    validator: {
      $jsonSchema: {
        bsonType: 'object',
        required: ['customerId', 'type', 'ts'],
        properties: {
          customerId: { bsonType: ['int', 'long'] },
          type: { bsonType: 'string' },
          ts: { bsonType: 'date' },
        },
      },
    },
    validationLevel: 'strict',
    validationAction: 'error',
  });
}
```
</details>

Click **Apply validation rules**, then:

- **Insert a broken document**: MongoDB now rejects it with `Document failed validation`.
- Log a **WhatsApp** message again: still accepted. The rules only cover what
  every interaction must have.

**Remove validation rules** resets it.

## Discussion

- **Schema on read:** each document describes itself; the screen reads the
  fields that matter for its type.
- **Tunable governance:** `validationLevel` (`strict` / `moderate`) and
  `validationAction` (`error` / `warn`). Start loose and tighten as the model
  settles.
- **One collection, one index:** the timeline becomes a single index lookup
  in Lab 5 (step 5.5), instead of eight lookups and a sort.

Next: [Lab 5 — Indexing documents](05-indexes.md)
