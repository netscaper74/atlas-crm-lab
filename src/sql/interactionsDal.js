// Relational DAL for polymorphic "interactions" (calls, emails, meetings,
// tickets, web visits). Classic design: one table per type (+ child tables
// for the list-valued attributes). Every new interaction type = new table(s)
// + changes to the INSERT routing + changes to the UNION below.

const TABLE = { call: 'calls', email: 'emails', meeting: 'meetings', ticket: 'tickets', webVisit: 'web_visits' };

export async function insertInteraction(db, i) {
  switch (i.type) {
    case 'call':
      return db.query('INSERT INTO calls (id, customer_id, ts, agent, direction, duration_sec, outcome) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [i._id, i.customerId, i.ts, i.agent, i.direction, i.durationSec, i.outcome]);
    case 'email':
      return db.query('INSERT INTO emails (id, customer_id, ts, campaign, subject, opened, clicks) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [i._id, i.customerId, i.ts, i.campaign, i.subject, i.opened, i.clicks]);
    case 'meeting':
      await db.query('INSERT INTO meetings (id, customer_id, ts, agent, location, agenda) VALUES ($1,$2,$3,$4,$5,$6)',
        [i._id, i.customerId, i.ts, i.agent, i.location, i.agenda]);
      for (const a of i.attendees || []) await db.query('INSERT INTO meeting_attendees (meeting_id, attendee) VALUES ($1,$2)', [i._id, a]);
      return;
    case 'ticket':
      await db.query('INSERT INTO tickets (id, customer_id, ts, priority, status, sla_hours) VALUES ($1,$2,$3,$4,$5,$6)',
        [i._id, i.customerId, i.ts, i.priority, i.status, i.slaHours]);
      for (const t of i.tags || []) await db.query('INSERT INTO ticket_tags (ticket_id, tag) VALUES ($1,$2)', [i._id, t]);
      return;
    case 'webVisit':
      await db.query('INSERT INTO web_visits (id, customer_id, ts, device, referrer, session_sec) VALUES ($1,$2,$3,$4,$5,$6)',
        [i._id, i.customerId, i.ts, i.device, i.referrer, i.sessionSec]);
      for (const p of i.pages || []) await db.query('INSERT INTO web_visit_pages (visit_id, page) VALUES ($1,$2)', [i._id, p]);
      return;
    default: {
      // A brand-new type has no table yet. Try anyway, to show what happens.
      const table = `${i.type.replace(/[^a-zA-Z]/g, '').toLowerCase()}_messages`;
      return db.query(`INSERT INTO ${table} (id, customer_id, ts) VALUES ($1,$2,$3)`, [i._id, i.customerId, i.ts]);
    }
  }
}

/** Customer timeline: UNION ALL across every type table, padded with NULLs. */
export const TIMELINE_SQL = `
SELECT 'call' AS type, id, ts, agent, direction, duration_sec, outcome,
       NULL AS campaign, NULL AS subject, NULL::boolean AS opened, NULL::int AS clicks,
       NULL AS location, NULL AS agenda, NULL AS attendees,
       NULL AS priority, NULL AS status, NULL::int AS sla_hours, NULL AS tags,
       NULL AS device, NULL AS referrer, NULL::int AS session_sec, NULL AS pages
  FROM calls WHERE customer_id = $1
UNION ALL
SELECT 'email', id, ts, NULL, NULL, NULL, NULL,
       campaign, subject, opened, clicks,
       NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM emails WHERE customer_id = $1
UNION ALL
SELECT 'meeting', m.id, m.ts, m.agent, NULL, NULL, NULL,
       NULL, NULL, NULL, NULL,
       m.location, m.agenda, (SELECT string_agg(attendee, ',') FROM meeting_attendees WHERE meeting_id = m.id),
       NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL
  FROM meetings m WHERE m.customer_id = $1
UNION ALL
SELECT 'ticket', t.id, t.ts, NULL, NULL, NULL, NULL,
       NULL, NULL, NULL, NULL, NULL, NULL, NULL,
       t.priority, t.status, t.sla_hours, (SELECT string_agg(tag, ',') FROM ticket_tags WHERE ticket_id = t.id),
       NULL, NULL, NULL, NULL
  FROM tickets t WHERE t.customer_id = $1
UNION ALL
SELECT 'webVisit', w.id, w.ts, NULL, NULL, NULL, NULL,
       NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
       w.device, w.referrer, w.session_sec, (SELECT string_agg(page, ',') FROM web_visit_pages WHERE visit_id = w.id)
  FROM web_visits w WHERE w.customer_id = $1
ORDER BY ts DESC
LIMIT 50`;

export async function getTimeline(db, customerId) {
  const { rows } = await db.query(TIMELINE_SQL, [customerId]);
  return rows;
}

export async function findLongCalls(db, minSec) {
  const { rows } = await db.query(
    'SELECT id, customer_id, ts, agent, direction, duration_sec, outcome FROM calls WHERE duration_sec >= $1 ORDER BY duration_sec DESC LIMIT 20',
    [minSec]
  );
  return rows;
}

export { TABLE };
