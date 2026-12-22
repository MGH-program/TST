// Test helpers:
//   createTestDb()      -> in-memory SQLite behind a D1-compatible API surface
//                          (prepared statements, .all()/.first()/.run(), .batch()),
//                          initialized from the real migration file
//   installFetchStub()  -> replaces global fetch so no real Telegram call happens
//   makeEnv / makeUpdate -> small factories
//
// The tests need Node.js 22.13+ (built-in node:sqlite module).

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TZ = 'Asia/Tehran';

// Fixed reference instants (UTC ms) around a Tehran midnight:
//   2025-12-01T20:15:00Z = 23:45 Tehran (Dec 1)
//   2025-12-01T20:30:00Z = 00:00 Tehran (Dec 2)  <- midnight boundary
//   2025-12-01T20:45:00Z = 00:15 Tehran (Dec 2)
export const T_BEFORE = Date.UTC(2025, 11, 1, 20, 15, 0);
export const T_MIDNIGHT = Date.UTC(2025, 11, 1, 20, 30, 0);
export const T_AFTER = Date.UTC(2025, 11, 1, 20, 45, 0);

function readMigration() {
  const first = fileURLToPath(new URL('../migrations/0001_initial_schema.sql', import.meta.url));
  const second = fileURLToPath(new URL('../migrations/0002_add_session_chat_id.sql', import.meta.url));
  const third = fileURLToPath(new URL('../migrations/0003_preserve_member_tags.sql', import.meta.url));
  const fourth = fileURLToPath(new URL('../migrations/0004_preserve_active_session_start.sql', import.meta.url));
  const fifth = fileURLToPath(new URL('../migrations/0005_exam_management.sql', import.meta.url));
  const sixth = fileURLToPath(new URL('../migrations/0006_add_idempotent_timer_splits.sql', import.meta.url));
  const seventh = fileURLToPath(new URL('../migrations/0007_add_user_theme_preferences.sql', import.meta.url));
  return `${readFileSync(first, 'utf8')}\n${readFileSync(second, 'utf8')}\n${readFileSync(third, 'utf8')}\n${readFileSync(fourth, 'utf8')}\n${readFileSync(fifth, 'utf8')}\n${readFileSync(sixth, 'utf8')}\n${readFileSync(seventh, 'utf8')}`;
}

function makeBound(sqlite, sql, params) {
  const isSelect = /^\s*select/i.test(sql);
  return {
    async all() {
      if (!isSelect) throw new Error('.all() used on non-SELECT: ' + sql);
      return { results: sqlite.prepare(sql).all(...params) };
    },
    async first() {
      if (!isSelect) throw new Error('.first() used on non-SELECT: ' + sql);
      const rows = sqlite.prepare(sql).all(...params);
      return rows[0] ?? null;
    },
    async run() {
      if (isSelect) throw new Error('.run() used on SELECT: ' + sql);
      const info = sqlite.prepare(sql).run(...params);
      return {
        success: true,
        meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
      };
    },
  };
}

export function createTestDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readMigration());

  const db = {
    prepare(sql) {
      // D1 allows .all()/.first()/.run() directly on the prepared statement
      // when there are no parameters to bind.
      const unbound = makeBound(sqlite, sql, []);
      return {
        ...unbound,
        bind(...params) {
          // Normalize undefined -> null like D1 does for missing bindings.
          return makeBound(sqlite, sql, params.map((p) => (p === undefined ? null : p)));
        },
      };
    },
    async batch(statements) {
      const results = [];
      sqlite.exec('BEGIN');
      try {
        for (const stmt of statements) {
          results.push(await stmt.run());
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
      return results;
    },
  };

  db.sqlite = sqlite; // exposed for direct assertions in tests
  return db;
}

// installFetchStub(failMethods?) -> replaces global fetch with a stub.
//   calls            -> every request: { url, method, body } (body = parsed
//                       JSON for text calls like sendMessage, null for
//                       metadata + decoded text for multipart sendDocument uploads)
//   failMethods      -> methods listed here answer ok:false (HTTP 500) so
//                       delivery failures can be simulated in tests
//   sent(method)     -> only the calls of that Telegram method
//   restore()        -> put the original fetch back
export function installFetchStub(failMethods = []) {
  const calls = [];
  const memberTags = new Map();
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const method = [
      'sendRichMessage',
      'editMessageText',
      'editMessageReplyMarkup',
      'sendMessage',
      'sendDocument',
      'answerCallbackQuery',
      'getChatMember',
      'setChatMemberTag',
    ].find((name) => u.includes(`/${name}`)) || 'other';
    let body = null;
    try {
      if (init && typeof init.body === 'string') body = JSON.parse(init.body);
      else if (init?.body instanceof FormData) {
        const document = init.body.get('document');
        body = {
          filename: document?.name || null,
          contentType: document?.type || null,
          size: document?.size || 0,
          content: document ? await document.text() : '',
          caption: init.body.get('caption'),
        };
      }
    } catch {
      body = null;
    }
    calls.push({ url: u, method, body });
    if (failMethods.includes(method)) {
      return new Response(JSON.stringify({ ok: false, description: 'simulated delivery failure' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    }

    let result = { message_id: calls.length };
    if (method === 'getChatMember') {
      const key = `${body.chat_id}:${body.user_id}`;
      const tag = memberTags.get(key) || '';
      result = { status: 'member', user: { id: body.user_id } };
      if (tag) result.tag = tag;
    } else if (method === 'setChatMemberTag') {
      const key = `${body.chat_id}:${body.user_id}`;
      memberTags.set(key, body.tag || '');
      result = true;
    }

    return new Response(JSON.stringify({ ok: true, result }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return {
    calls,
    sent(method) {
      return calls.filter((c) => c.method === method);
    },
    setMemberTag(chatId, userId, tag) {
      memberTags.set(`${chatId}:${userId}`, tag || '');
    },
    getMemberTag(chatId, userId) {
      return memberTags.get(`${chatId}:${userId}`) || '';
    },
    restore() {
      globalThis.fetch = original;
    },
  };
}

export function makeEnv(db) {
  return {
    DB: db,
    TELEGRAM_BOT_TOKEN: '12345:test-token',
    TELEGRAM_WEBHOOK_SECRET: 'test-secret',
    DEFAULT_TIME_ZONE: TZ,
  };
}

export function makeUpdate({ updateId = 1, userId = 100, chatId = null, chatType = 'private', text, firstName = 'Ali' } = {}) {
  const id = chatId ?? userId; // private chats share the user id as chat id
  return {
    update_id: updateId,
    message: {
      message_id: Math.floor(Math.random() * 100000),
      from: { id: userId, is_bot: false, first_name: firstName, language_code: 'fa' },
      chat: { id, type: chatType, title: chatType !== 'private' ? 'Test Group' : undefined },
      date: Math.floor(Date.now() / 1000),
      text,
    },
  };
}
