// Small JSON files in STATE_DIR. In Docker this is a named volume, so the
// state survives the restarts that `docker compose watch` does on every save.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

export function readState(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(config.stateDir, `${name}.json`), 'utf8')); } catch { return fallback; }
}

export function writeState(name, value) {
  try {
    fs.mkdirSync(config.stateDir, { recursive: true });
    fs.writeFileSync(path.join(config.stateDir, `${name}.json`), JSON.stringify(value, null, 2));
  } catch { /* read-only filesystem: keep it in memory */ }
}

// ---- steps the attendee asked to have solved for them
let solved = new Set(readState('solved', []));
export const isSolved = (step) => solved.has(step);
export const solvedSteps = () => [...solved];
export function setSolved(step, on) {
  if (on) solved.add(step); else solved.delete(step);
  writeState('solved', [...solved]);
}
export function clearSolved() { solved = new Set(); writeState('solved', []); }
