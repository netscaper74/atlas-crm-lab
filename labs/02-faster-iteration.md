# Lab 2 — Faster iteration (v1 → v2 → v3)

**Time:** 20 minutes · **File:** `src/labs/lab2-iteration.js` · **Screen:** Leads

## The story

This is the deck's *"How schema evolves over time"* example as a feature of
the CRM. The sales team asks for more on a **lead** in each release:

| Version | Requirement |
|---|---|
| v1 | `_id`, `name`, `company` |
| v2 | + `title`, `contactDate` (new simple fields) |
| v3 | + `phones`: zero to N `{ type, number }` |

The relational code for each version is already written in `src/sql/leads/`
(`v1.js`, `v2.js`, `v3.js`, `v3_1.js`). You write the MongoDB code **once**,
for v1, and never change it again.

## Steps 2.1 and 2.2 — The v1 code

Header: **MongoDB**. Open **Leads**, click **Fill with sample data → Save
lead**, then **Open lead** for #1. Implement both functions:

<details><summary>Solution</summary>

```js
export async function saveLead(db, lead) {
  await db.collection('leads').insertOne(lead);
}

export async function findLeadById(db, id) {
  return db.collection('leads').findOne({ _id: id });
}
```
</details>

## Step 2.3 — Shapes side by side

The release card shows **MongoDB leads: step 2.3 to do**. The v2+ app stamps
every lead it writes with `schemaVersion` (the **schema versioning pattern**);
v1 leads have none. Implement `countLeadsBySchemaVersion`:

<details><summary>Solution</summary>

```js
export async function countLeadsBySchemaVersion(db) {
  return db.collection('leads').aggregate([
    { $group: { _id: { $ifNull: ['$schemaVersion', 1] }, count: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ]).toArray();
}
```
</details>

## Release v2

1. Click **Release version 2**. The release card turns red:
   **PostgreSQL schema: version 1, behind the code**.
2. The New lead form now has *Title* and *Contact date*. Fill it and save.
   - PostgreSQL: `column "title" of relation "leads" does not exist`. The new
     code **cannot run** before the migration. Code and database releases are
     coupled.
   - MongoDB: saved. No code change.
3. Click **Run PostgreSQL migration to v2** and look at the `ALTER TABLE`
   statements in the inspector. Save again: now it works.
4. Switch the header to **PostgreSQL** and open lead #1: `title` and
   `contactDate` are **NULL** on every old row. On **MongoDB**, lead #1 is
   exactly the document v1 stored.

Click **Code changes**: the PostgreSQL data-access code diff next to your
MongoDB file, with **0 lines changed**.

## Release v3 (and the bug from the deck)

1. **Release version 3**. Save a lead with a phone number: PostgreSQL fails
   (`relation "lead_phones" does not exist`); MongoDB saves.
2. **Run PostgreSQL migration to v3** (a new child table) and save again.
3. Header **PostgreSQL**, open **lead #1**: **not found**. The v3 fetch
   uses an inner join with `lead_phones`, so every lead without phones
   disappears, which is every lead created before v3. This is the deck's "with
   bugs removed" slide. The drawer footer shows that MongoDB finds it.
4. Click **Release hotfix 3.1** (`LEFT OUTER JOIN` plus NULL handling in the
   unwind loop) and open lead #1 again. It's fixed, after one more release.

The release card now shows v1, v2 and v3 leads side by side in one
collection.

## Discussion

| | PostgreSQL | MongoDB |
|---|---|---|
| DDL per release | `ALTER TABLE`, `CREATE TABLE` | none |
| Release order | migration before code, coordinated with DBAs | independent |
| Data-access changes | INSERT, SELECT, mapping, transaction, JOIN, unwind | none |
| Old records | NULL-filled columns | untouched; new fields only on new documents |
| New bug surface | inner vs outer join, unwind logic | — |

A fair note: on PostgreSQL 11+, `ADD COLUMN` with no default changes only
metadata. It still takes an `ACCESS EXCLUSIVE` lock that waits behind long
transactions and blocks everything queued after it. The bigger cost is
organisational: coordinated releases, rollback plans, and code changes in
several places.

**Start over** resets this lab to version 1.

Next: [Lab 3 — Read performance](03-read-performance.md)
