import test from 'node:test';
import assert from 'node:assert/strict';
import { createD1Compat } from '../tgcloud/lib/d1-compat.js';
import {
  sendMessage,
  sendRichMessage,
  sendDocument,
  editRichMessageWithDocument,
} from '../src/telegram.js';

function mockSqlTag(strings, ...values) {
  return {
    text: strings.reduce((result, part, index) => result + part + (index < values.length ? '?' : ''), ''),
    values,
  };
}

test('Telegram Serverless D1 adapter maps positional bindings to SDK SQL fragments', async () => {
  const calls = [];
  const sdkDb = {
    async get(fragment) { calls.push({ method: 'get', fragment }); return { id: 7 }; },
    async all(fragment) { calls.push({ method: 'all', fragment }); return [{ id: 7 }]; },
    async run(statement, bindings) {
      calls.push({ method: 'run', statement, bindings });
      return { rowsAffected: 1, lastInsertRowid: 42, rows: [] };
    },
  };
  const db = createD1Compat(sdkDb, mockSqlTag);

  const first = await db.prepare("SELECT id FROM users WHERE first_name = '?' AND telegram_id = ? -- ? ignored\n")
    .bind(123)
    .first();
  assert.deepEqual(first, { id: 7 });
  assert.deepEqual(calls[0].fragment.values, [123]);

  const all = await db.prepare('SELECT id FROM users WHERE telegram_id = ?').bind(456).all();
  assert.deepEqual(all.results, [{ id: 7 }]);
  assert.deepEqual(calls[1].fragment.values, [456]);

  const result = await db.prepare('INSERT INTO users (telegram_id, first_name) VALUES (?, ?)')
    .bind(789, 'Test')
    .run();
  assert.deepEqual(result.meta, { changes: 1, last_row_id: 42 });
  assert.equal(calls[2].statement, 'INSERT INTO users (telegram_id, first_name) VALUES (:p0, :p1)');
  assert.deepEqual(calls[2].bindings, { ':p0': 789, ':p1': 'Test' });
});

test('Telegram Serverless API adapter passes standard and Rich Message methods directly', async () => {
  const calls = [];
  const api = new Proxy({}, {
    get(_target, method) {
      return async (payload) => { calls.push({ method, payload }); return { ok: true }; };
    },
  });
  class FakeInputFile {
    constructor(bytes, filename, options) { Object.assign(this, { bytes, filename, options }); }
  }
  const env = { API: api, InputFile: FakeInputFile };

  await sendMessage(env, -100, 'hello');
  await sendRichMessage(env, -100, '<tg-rich-message />');
  await sendDocument(env, 100, '<html/>', 'report.html', 'report', 'text/html; charset=utf-8');
  await editRichMessageWithDocument(env, 100, 5, { html: 'report' }, '<html/>', 'report.html');

  assert.equal(calls[0].method, 'sendMessage');
  assert.equal(calls[0].payload.parse_mode, 'HTML');
  assert.equal(calls[1].method, 'sendRichMessage');
  assert.equal(calls[1].payload.rich_message.is_rtl, true);
  assert.equal(calls[2].method, 'sendDocument');
  assert.equal(calls[2].payload.document.filename, 'report.html');
  assert.equal(calls[3].method, 'editMessageText');
  assert.equal(calls[3].payload.report.filename, 'report.html');
});
