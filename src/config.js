import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// On a shared Atlas cluster give every attendee their own database:
// ATTENDEE=serkan  ->  database "crm_serkan"
const attendee = (process.env.ATTENDEE || '').trim();
const slug = attendee.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export const config = {
  attendee: attendee || 'local',
  // MONGODB_URI is set by docker-compose; ATLAS_URI lets you point at Atlas
  mongoUri: process.env.MONGODB_URI || process.env.ATLAS_URI || 'mongodb://localhost:27017',
  mongoDb: process.env.MONGODB_DB || (slug ? `crm_${slug}` : 'atlas_crm'),
  postgresUrl: process.env.POSTGRES_URL || 'postgres://crm:crm@localhost:5432/crm',
  seedCustomers: parseInt(process.env.SEED_CUSTOMERS || '20000', 10),
  port: parseInt(process.env.PORT || '3000', 10),
  // load the sample data on first start (docker compose sets it to true)
  autoSeed: /^(1|true|yes)$/i.test(process.env.AUTO_SEED || ''),
  // lab progress, "solved for me" steps, seed marker; a volume in Docker
  stateDir: process.env.STATE_DIR || path.join(ROOT, '.lab-state'),
  // set by docker-compose: the lab files live on the host, the app can't rewrite them
  inContainer: /^(1|true|yes)$/i.test(process.env.IN_CONTAINER || ''),
  // npm run demo passes --solution; LAB_MODE=solution does the same
  labMode: process.argv.includes('--solution') || (process.env.LAB_MODE || 'lab').toLowerCase() === 'solution' ? 'solution' : 'lab',
};
