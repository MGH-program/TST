import { runDailyCron } from '../lib/reports.js';
import { createRuntimeEnv } from '../lib/runtime.js';

export default async function (_input = {}, ctx = {}) {
  // Telegram Serverless schedule timestamps are Unix seconds; the existing
  // report engine accepts UTC epoch milliseconds.
  const scheduledAtSeconds = ctx?.task?.schedule?.time;
  const scheduledAtMs = Number.isFinite(scheduledAtSeconds)
    ? scheduledAtSeconds * 1000
    : Date.now();
  return runDailyCron(createRuntimeEnv(), scheduledAtMs);
}
