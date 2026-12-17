-- Relational model of the SAME customer object the app works with.
-- One Customer object  ->  8 tables.

DROP TABLE IF EXISTS order_items, orders, customer_interests, customer_tags, customer_preferences, phones, addresses, customers CASCADE;
DROP TABLE IF EXISTS calls, emails, meetings, meeting_attendees, tickets, ticket_tags, web_visits, web_visit_pages CASCADE;

CREATE TABLE customers (
  id            BIGSERIAL PRIMARY KEY,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  email         TEXT NOT NULL,
  company       TEXT,
  segment       TEXT,
  status        TEXT,
  customer_type TEXT,
  loyalty_tier  TEXT,
  loyalty_points INTEGER,
  gender        TEXT,
  occupation    TEXT,
  account_manager TEXT,
  dob           DATE,
  annual_spend  INTEGER,
  created_at    TIMESTAMPTZ
);

CREATE TABLE customer_tags (
  customer_id  BIGINT NOT NULL REFERENCES customers(id),
  tag          TEXT NOT NULL,
  position     SMALLINT NOT NULL,
  PRIMARY KEY (customer_id, tag)
);

-- one-to-one: the preferences sub-object
CREATE TABLE customer_preferences (
  customer_id        BIGINT PRIMARY KEY REFERENCES customers(id),
  language           TEXT,
  contact_channel    TEXT,
  marketing_consent  BOOLEAN,
  sms_consent        BOOLEAN,
  favorite_category  TEXT,
  notification       TEXT
);

CREATE TABLE addresses (
  id           BIGSERIAL PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(id),
  type         TEXT,
  street       TEXT,
  city         TEXT,
  country      TEXT,
  position     SMALLINT NOT NULL            -- keep array order
);

CREATE TABLE phones (
  id          BIGSERIAL PRIMARY KEY,
  address_id  BIGINT NOT NULL REFERENCES addresses(id),
  type        TEXT,
  number      TEXT,
  position    SMALLINT NOT NULL
);

CREATE TABLE customer_interests (
  customer_id  BIGINT NOT NULL REFERENCES customers(id),
  interest     TEXT NOT NULL,
  position     SMALLINT NOT NULL,
  PRIMARY KEY (customer_id, interest)
);

CREATE TABLE orders (
  id           BIGSERIAL PRIMARY KEY,
  customer_id  BIGINT NOT NULL REFERENCES customers(id),
  order_date   TIMESTAMPTZ,
  status       TEXT,
  total        NUMERIC(12,2)
);

CREATE TABLE order_items (
  id        BIGSERIAL PRIMARY KEY,
  order_id  BIGINT NOT NULL REFERENCES orders(id),
  sku       TEXT,
  name      TEXT,
  qty       INTEGER,
  price     NUMERIC(12,2),
  position  SMALLINT NOT NULL
);

-- Foreign-key indexes (every join needs one)
CREATE INDEX addresses_customer_idx     ON addresses(customer_id);
CREATE INDEX phones_address_idx         ON phones(address_id);
CREATE INDEX orders_customer_idx        ON orders(customer_id);
CREATE INDEX order_items_order_idx      ON order_items(order_id);

-- Indexes for the Lab 5 equivalent queries (so the comparison is fair)
CREATE INDEX customer_interests_interest_idx ON customer_interests(interest);
CREATE INDEX addresses_city_type_idx         ON addresses(city, type);
CREATE INDEX addresses_country_idx           ON addresses(country);
CREATE INDEX phones_number_idx               ON phones(number);
CREATE INDEX customers_spend_idx             ON customers(annual_spend DESC, id);

-- Interactions: one table per type (classic relational design for polymorphic data)
CREATE TABLE calls (
  id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL REFERENCES customers(id), ts TIMESTAMPTZ NOT NULL,
  agent TEXT, direction TEXT, duration_sec INTEGER, outcome TEXT
);
CREATE TABLE emails (
  id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL REFERENCES customers(id), ts TIMESTAMPTZ NOT NULL,
  campaign TEXT, subject TEXT, opened BOOLEAN, clicks INTEGER
);
CREATE TABLE meetings (
  id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL REFERENCES customers(id), ts TIMESTAMPTZ NOT NULL,
  agent TEXT, location TEXT, agenda TEXT
);
CREATE TABLE meeting_attendees (meeting_id BIGINT NOT NULL REFERENCES meetings(id), attendee TEXT NOT NULL);
CREATE TABLE tickets (
  id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL REFERENCES customers(id), ts TIMESTAMPTZ NOT NULL,
  priority TEXT, status TEXT, sla_hours INTEGER
);
CREATE TABLE ticket_tags (ticket_id BIGINT NOT NULL REFERENCES tickets(id), tag TEXT NOT NULL);
CREATE TABLE web_visits (
  id BIGINT PRIMARY KEY, customer_id BIGINT NOT NULL REFERENCES customers(id), ts TIMESTAMPTZ NOT NULL,
  device TEXT, referrer TEXT, session_sec INTEGER
);
CREATE TABLE web_visit_pages (visit_id BIGINT NOT NULL REFERENCES web_visits(id), page TEXT NOT NULL);

CREATE INDEX calls_customer_ts_idx      ON calls(customer_id, ts DESC);
CREATE INDEX emails_customer_ts_idx     ON emails(customer_id, ts DESC);
CREATE INDEX meetings_customer_ts_idx   ON meetings(customer_id, ts DESC);
CREATE INDEX tickets_customer_ts_idx    ON tickets(customer_id, ts DESC);
CREATE INDEX web_visits_customer_ts_idx ON web_visits(customer_id, ts DESC);
CREATE INDEX meeting_attendees_idx      ON meeting_attendees(meeting_id);
CREATE INDEX ticket_tags_idx            ON ticket_tags(ticket_id);
CREATE INDEX web_visit_pages_idx        ON web_visit_pages(visit_id);
CREATE INDEX calls_duration_idx         ON calls(duration_sec);

-- Indexes for the CRM screens (lists, activity feed, orders). MongoDB gets the
-- same ones when the sample data is loaded (src/db/appIndexes.js).
CREATE INDEX customers_name_idx         ON customers(last_name, first_name, id);
CREATE INDEX customers_created_idx      ON customers(created_at DESC, id);
CREATE INDEX orders_date_idx            ON orders(order_date DESC, id DESC);
CREATE INDEX calls_ts_idx               ON calls(ts DESC);
CREATE INDEX emails_ts_idx              ON emails(ts DESC);
CREATE INDEX meetings_ts_idx            ON meetings(ts DESC);
CREATE INDEX tickets_ts_idx             ON tickets(ts DESC);
CREATE INDEX web_visits_ts_idx          ON web_visits(ts DESC);
