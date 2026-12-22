import { api, db, InputFile } from 'sdk';
import { sql } from 'sdk/db';
import { createD1Compat } from './d1-compat.js';

// Keep the existing bot's timezone unchanged. This value is intentionally
// non-secret and is used by reports, date parsing and the midnight schedule.
export function createRuntimeEnv() {
  return {
    DB: createD1Compat(db, sql),
    API: api,
    InputFile,
    DEFAULT_TIME_ZONE: 'Asia/Tehran',
  };
}
