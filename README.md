# Atlas CRM — Document Model Lab

A working CRM web application (dashboard, customers, customer profile, leads,
orders, support tickets, activity feed) that runs on **PostgreSQL and MongoDB at the same time**. A
switch in the header picks which engine the screens read from, and a **query
inspector** at the bottom shows what each screen cost on both: round trips,
rows or documents, time, and the actual SQL statements and MongoDB commands.

Attendees make the MongoDB side work themselves, step by step. Every lab step
is a function in `src/labs/`. Until it is written, the screens that need it
show **"Your turn: step x.y"** when MongoDB is selected. The **Setup** panel
(top right) lists all 21 steps with their status, a *before / after* code view
and a *Try it* link to the screen that uses the step.

| Lab | Topic | Where you see it in the CRM |
|---|---|---|
| 1 | Direct object mapping | New customer, customer profile, Edit profile, Preferences switches (nested `$set`), add address / phone, remove interest |
| 2 | Faster iteration (v1 → v2 → v3) | Leads: release new versions, PostgreSQL migrations, the inner-join bug and the 3.1 hotfix |
| 3 | Read performance | Customer profile vs. 8-table JOIN, quick view with projection, Under the hood → Performance (plans, benchmark) |
| 4 | Flexible schema | Customer timeline, Log activity (incl. a new WhatsApp type), Activity → long calls, Under the hood → Schema (validation) |
| 5 | Indexing documents | Customer filters and caller ID run your queries; Under the hood → Indexes: COLLSCAN → IXSCAN |

It follows the two decks *"MongoDB Document Model"* and *"How schema evolves
over time — MongoDB vs RDBMSes"*: the leads release flow is the deck's
contact v1/v2/v3 example, the update steps are the deck's scenarios 6–7 (add
an address, add a phone where the city is London), and the index scenarios
are the deck's customer queries (work address in Dubai, interest in football,
annual spend + UAE address).

---

## What you need

- **Docker** with **Compose 2.23 or newer** (`docker compose version`)
- An editor. No local Node.js or databases are needed.

## Quick start

```bash
cp .env.example .env
docker compose watch
```

That one command:

1. starts **MongoDB 8**, **PostgreSQL 16** and the **CRM app**,
2. loads the sample data on first start (about 20,000 customers into both
   databases; the Setup panel shows the progress),
3. keeps watching your files: when you save a file in `src/`, Compose syncs
   it into the container and restarts the app.

Open <http://localhost:3000>. The **Setup** panel opens on the first visit;
it always shows the next step, with **Solve it for me** and **Before / after**.
The written guide is in [`labs/`](labs):

1. [Setup](labs/00-setup.md)
2. [Lab 1 — Direct object mapping](labs/01-object-mapping.md)
3. [Lab 2 — Faster iteration](labs/02-faster-iteration.md)
4. [Lab 3 — Read performance](labs/03-read-performance.md)
5. [Lab 4 — Flexible schema](labs/04-flexible-schema.md)
6. [Lab 5 — Indexing documents](labs/05-indexes.md)

Stop with `Ctrl+C`; `docker compose down` removes the containers (add `-v`
to also drop the data and the lab progress).

### Every step in the lab files

Each step is marked in its file, with a placeholder to replace:

```js
export async function findCustomerById(db, id) {
  // ▶ LAB 1.2
  throw Lab.todo('1.2');
  // ◀ LAB 1.2
}
```

Lab 5 scenarios use `Lab.TODO` for the filter and index values instead.

### Before / after

Click **before / after** on any step in the Setup panel. Under the step, its
lab, its status and a one-line summary, the window has three sections:

1. **Code**: **Before** (the starter) and **After** (the reference solution)
   with the changed lines highlighted.
2. **MongoDB**: the command **your running app** sends for a sample call,
   next to the one the reference solution sends, with a check: *Same as the
   reference*, *Different from the reference* or *Not written yet*. The commands
   are recorded, not executed, so previewing a write step never changes data.
3. **PostgreSQL**: what the relational side does for the same call: every SQL
   statement in order with its parameters, rows and time, the source file it
   comes from, and any error (logging a WhatsApp message fails: there is no
   table for it). It runs for real inside a transaction that is always rolled
   back, so the data does not change. For Lab 5 it also lists the relational
   indexes that serve the query.

### Solve it for me

**Solve it for me** does not write into your file: with `docker compose
watch`, files only sync from your machine into the container, so a change made
inside the container would be overwritten by your next save. Instead, the app
remembers the solved step (in the `lab-state` volume) and runs the reference
solution for it **until you write your own**. As soon as your function no
longer throws `Lab.todo(...)`, your code runs again.

### Using a shared Atlas cluster

Create a `.env` next to `docker-compose.yml`:

```
ATLAS_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority
ATTENDEE=serkan               # -> your own database "crm_serkan"
```

The Setup panel shows the attendee name and database under **Your
workspace**. PostgreSQL still runs in Docker.

For the **benchmark** on Under the hood → Performance, PostgreSQL then runs on the
laptop while Atlas is across the network, so latency dominates. For a
like-for-like timing comparison use the local MongoDB container. Round trips,
rows returned, statements and plans compare fairly either way.

### A million customers

The default 20,000 customers keep the workshop quick. For a performance demo,
load more: set `SEED_CUSTOMERS` in `.env` (up to 2,000,000) and start again.
When the number changes, the app reloads the sample data at the new size.

```
SEED_CUSTOMERS=1000000
```

| | 1,000,000 customers |
| --- | --- |
| PostgreSQL | about 35 million rows (customers in 8 tables, interactions in 8 more), about 4 GB |
| MongoDB | 1 million customer documents and 6 million interactions |
| Load time | about 2–4 minutes for both databases at once, then the indexes (PostgreSQL alone measured 2 min 19 s) |
| Docker | give Docker Desktop at least 8 GB of memory and 10 GB of free disk |

Progress shows in Setup, step 0, and in `docker compose logs -f app`. A file
saved under `src/` restarts the app; if that happens mid-load, the load starts
again on the next start.

What changes with large data:

- **Dashboard figures and order totals** add up every customer, which takes
  seconds on both engines. Above 100,000 customers they are cached and
  refreshed every minute; the pages say when. Recent activity stays live.
- **Under the hood → Schema** reads the fields from a random sample of 50,000
  interactions.
- **Before Lab 5**, the MongoDB customer filters, caller ID and long calls
  (step 4.3) read every document and take a second or more. That is the point
  of Lab 5: the same screens answer in milliseconds once the indexes exist. The
  name search (a "contains" match) reads every document on both engines.

Both engines start with the indexes the CRM screens need (lists, timelines,
the activity feed, orders): `src/sql/schema.sql` and `src/db/appIndexes.js`.
Lab 5 adds the indexes for its own queries.

### Without Docker for the app

If attendees prefer to run Node.js themselves (Node 20+):

```bash
docker compose up -d mongodb postgres
npm install
npm run seed
npm start            # node --watch: restarts when you save a file
```

## The application

| Screen | What it does | Lab steps it uses on MongoDB |
|---|---|---|
| **Dashboard** | Customers, revenue, average spend, open tickets, segments, countries, top spenders, recent activity | — (aggregation with `$facet`, `$lookup`) |
| **Customers** | Search, filters (segment, interest, country, city, address type, minimum spend), sort, paging, quick view | 3.2, 5.1–5.4 |
| **Search box** | Name or email; a phone number does a caller-ID lookup | 5.3 |
| **New customer** | One form → one customer object | 1.1 |
| **Customer profile** | Header with status, loyalty tier and 12-month KPIs; basic information, tags and interests; address cards; preferences (language, contact channel, marketing / SMS consent, notifications, saved as you change them); recent activities and orders; edit, log activity, add address or phone, delete | 1.2–1.6, 4.1, 4.2 |
| **Leads** | Release v1 → v2 → v3 (+ hotfix), PostgreSQL migrations, code diff, create and open leads | 2.1–2.3 |
| **Orders** | All orders with customer, items, status filter and totals per status | — (`$unwind` + `$facet`) |
| **Support tickets** | Tickets with priority and status, open / resolved filter | — (`$lookup`) |
| **Activity** | Latest interactions of all types, filter by type, long calls | 4.3 |
| **Under the hood** | Performance (explain, benchmark), Indexes (Lab 5 scenarios), Schema (shapes, validation) | 3.1, 4.4, 5.1–5.6 |

Every request runs on **both** engines (writes go to both, so the data stays
in step), and the page shows the engine picked in the header. The **query
inspector** keeps the last 10 requests; **Show statements** lists what each
engine actually received.

## Project layout

```
public/            the single-page app (no build step)
server.js          REST API: every operation on PostgreSQL AND MongoDB
src/labs/          ← attendees edit these 5 files (▶ LAB x.y markers)
src/solutions/     reference solutions
src/starter/       pristine copies of src/labs (the "before" in the Setup panel)
src/crm/           CRM screens that are not lab steps (lists, dashboard, feed)
src/sql/           the relational side: schema, data-access code, lead v1/v2/v3/v3.1
src/steps.js       the step catalogue shown in the Setup panel
src/data/          deterministic fake-data generator
src/seed.js        loads both databases with the same data
src/state.js       lab progress, solved steps, seed marker (the lab-state volume)
Dockerfile, docker-compose.yml   the app + MongoDB + PostgreSQL, with watch rules
```

- `docker compose watch` (or `npm start` outside Docker) restarts the app
  when you save a file; the page picks up the change on the next click.
- `LAB_MODE=solution docker compose watch` (or `npm run demo`) runs
  `src/solutions` for every step: use it to present the whole flow or to check
  an environment before the session.
- To reset an attendee's file: `cp src/starter/lab1-object-mapping.js src/labs/`.

### Resetting

**Setup → Reset all labs** (next to "Lab steps") starts everything again from
step 1. It clears the steps solved for you, reloads the sample data in both
databases (removing what you created), puts Leads back to release version 1,
and removes the Lab 5 indexes and the validation rules.

Your **code** is the one thing the app can't reset under `docker compose watch`:
the files are on your computer, and Compose only syncs them into the
container. The dialog shows the command to run in the project folder:

```bash
cp src/starter/*.js src/labs/                      # macOS / Linux
Copy-Item src\starter\*.js src\labs\           # Windows PowerShell
```

Compose syncs the files and restarts the app. With `npm start` (no Docker for
the app), the dialog offers a checkbox to replace the files for you; it keeps
a backup in `.lab-state/backups`.

Smaller resets: Leads → **Start over** (release flow only), Under the hood → Schema
→ **Remove validation rules**, Under the hood → Indexes → **Drop index**.
`docker compose down -v` removes the containers, the data and the lab progress.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `docker compose watch` is not recognised, or `sync+restart` is rejected | Update Docker Desktop / Compose to 2.23 or newer |
| Setup shows a database as not reachable | `docker compose ps`; with Atlas, check `ATLAS_URI` and the IP access list |
| Step 0 is not done | Setup → **Load sample data**, or `docker compose exec app npm run seed` |
| A saved file doesn't seem to change anything | Look at the `watch` output for the sync and restart, and at `docker compose logs app` for syntax errors |
| Port 3000, 5432 or 27017 already in use | Another copy of the lab (or a local database) is still running: `docker ps`, then `docker compose down` in that folder or `docker rm -f <container>` |
| A step stays "Next" after editing | Replace the `throw Lab.todo(...)` line (Lab 5: every `Lab.TODO`) and save; check `docker compose logs app` for syntax errors |
| Before / after says *Different from the reference* | Compare the two generated queries: field names, operators and nesting must match what the screen expects |
| Atlas connection times out | Add your IP to the Atlas access list |
