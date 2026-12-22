// Cloudflare Worker entry point.
//
// Routes:
//   POST /webhook  -> Telegram updates (validated by secret header)
//   GET  /health   -> simple health check
//   scheduled      -> daily reports via Cron Triggers

import { handleUpdate } from './commands.js';
import { runDailyCron } from './reports.js';

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/health') {
      if (request.method !== 'GET') return json({ ok: false, error: 'method not allowed' }, 405);
      let dbOk = false;
      try {
        await env.DB.prepare('SELECT 1 AS ok').first();
        dbOk = true;
      } catch {
        dbOk = false;
      }
      return json({ ok: true, db: dbOk, time_zone: env.DEFAULT_TIME_ZONE || 'Asia/Tehran' });
    }

    if (url.pathname === '/webhook') {
      if (request.method !== 'POST') return json({ ok: false, error: 'method not allowed' }, 405);

      // Reject anything that does not carry Telegram's secret header.
      const secret = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
      if (!env.TELEGRAM_WEBHOOK_SECRET || secret !== env.TELEGRAM_WEBHOOK_SECRET) {
        return json({ ok: false, error: 'forbidden' }, 403);
      }

      let update;
      try {
        update = await request.json();
      } catch {
        return json({ ok: false, error: 'bad request' }, 400);
      }

      try {
        await handleUpdate(env, update);
      } catch (err) {
        console.error(`update handling error: ${err.message}`);
      }
      // Always answer 200 so Telegram does not redeliver in a loop; errors
      // are logged and the per-update processing already handles failures.
      return json({ ok: true });
    }

    return json({ ok: false, error: 'not found' }, 404);
  },

  async scheduled(event, env) {
    try {
      // The scheduled timestamp is the configured local midnight in UTC
      // (20:30 for Asia/Tehran) and is used as the exact reporting boundary.
      await runDailyCron(env, event.scheduledTime || Date.now());
    } catch (err) {
      console.error(`cron run failed: ${err.message}`);
      throw err; // let Cloudflare retry; the job is idempotent
    }
  },
};
