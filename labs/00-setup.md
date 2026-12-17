# Setup

**Time:** 10 minutes · **You need:** Docker with Compose 2.23+ and an editor

## 1. Start everything

In the project folder:

```bash
docker compose watch
```

This builds the CRM app and starts three services:

| Service | What it is |
|---|---|
| `app` | the CRM, on <http://localhost:3000> |
| `mongodb` | MongoDB 8.0 on `localhost:27017` |
| `postgres` | PostgreSQL 16 on `localhost:5432` (user `crm`, password `crm`) |

Leave it running. From now on, every time you **save a file in `src/`**,
Compose syncs it into the container and restarts the app. The terminal shows
each sync.

> **Shared Atlas cluster?** Before you start, create `.env` with
> `ATLAS_URI=mongodb+srv://…` and `ATTENDEE=<your name>`. You get your own
> database, `crm_<your name>`.

## 2. Step 0: the sample data

On first start the app loads **the same CRM data** into both databases:

| | PostgreSQL | MongoDB |
|---|---|---|
| Customers with addresses, phones, interests, orders, order items | 8 tables, ~420,000 rows | 1 collection, 20,000 documents |
| Interactions (calls, emails, meetings, tickets, web visits) | 8 tables | 1 collection |
| Leads | `leads` table, version 1 | `leads` collection |

Open <http://localhost:3000>. The **Setup** panel opens by itself. While the
data loads, its first card shows **step 0** with a progress bar. When it says
*Done* (under a minute), you are ready.

## 3. Find your way around

- **The CRM:** Dashboard, Customers, Leads, Activity, Database. With
  **PostgreSQL** selected in the header everything already works. Click
  around.
- **Engine switch** (header): PostgreSQL or MongoDB. Every request runs on
  both; the screen shows the one you picked.
- **Query inspector** (bottom bar): round trips, rows or documents, and time
  on both engines for the last request. **Show statements** lists the SQL and
  MongoDB commands. The dropdown keeps the last 10 requests.
- **Setup** (top right, with a counter like `0/21`):
  - the big card is your **next step**: what to write and where, plus
    **Solve it for me**, **Before / after** (starter, reference and the
    generated query) and **Try it**,
  - below it, every step: **Done**, **Solved for you**, **Next** or
    **Locked**. Click any step to see its card.
  - **Your workspace** shows your database.

## 4. How a step works

1. Switch the header to **MongoDB** and use the CRM. A screen that needs
   code you haven't written shows **"Your turn: step x.y"**.
2. Open the file it names in `src/labs/`. Between the `// ▶ LAB x.y` and
   `// ◀ LAB x.y` markers, replace `throw Lab.todo('x.y');` with your code,
   and save.
3. Watch the terminal: Compose syncs the file and restarts the app. Click
   **Try again**. The step turns **Done** and the next one unlocks.

Check your work with **before / after**: next to the starter and the reference
code, **Generated query** shows the MongoDB command your running app sends and
the one the reference sends, and tells you whether they are the same.

Stuck? **Solve it for me** makes the app run the reference solution for that
step without touching your file. Your own code takes over again as soon as you
write it.

Next: [Lab 1 — Direct object mapping](01-object-mapping.md)
