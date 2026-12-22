// Tests for command parsing and command flows through handleUpdate().
// Telegram API calls are stubbed; the database is in-memory SQLite with the
// real migration schema.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createTestDb,
  installFetchStub,
  makeEnv,
  makeUpdate,
  TZ,
  T_BEFORE,
  T_MIDNIGHT,
} from './helpers.js';

import { parseCommand } from '../src/commands.js';
import { handleUpdate } from '../src/commands.js';
import { splitTimersAtBoundary } from '../src/timer.js';
import * as dbApi from '../src/database.js';

// ---------------------------------------------------------------------------
// Command parsing (groups: with and without @bot username)
// ---------------------------------------------------------------------------

test('parseCommand: plain private command', () => {
  const parsed = parseCommand('/s');
  assert.equal(parsed.command, 's');
  assert.equal(parsed.botUsername, null);
  assert.equal(parsed.args, '');
});

test('parseCommand: group command addressed to the bot, subject with spaces', () => {
  const parsed = parseCommand('/s@My_StudyBot Mathematics 2');
  assert.equal(parsed.command, 's');
  assert.equal(parsed.botUsername, 'my_studybot');
  assert.equal(parsed.args, 'Mathematics 2');
});

test('parseCommand: /p@bot without args', () => {
  const parsed = parseCommand('/p@My_StudyBot');
  assert.equal(parsed.command, 'p');
  assert.equal(parsed.args, '');
});

test('parseCommand: non-command text returns null', () => {
  assert.equal(parseCommand('hello world'), null);
  assert.equal(parseCommand(''), null);
});

test('/menu sends a Rich Message with the requested button styles', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(makeEnv(db), makeUpdate({ updateId: 1, text: '/menu' }), T_BEFORE);

    const menu = stub.sent('sendRichMessage')[0].body.rich_message;
    const replyKeyboard = stub.sent('sendMessage')[0].body.reply_markup;
    assert.equal(replyKeyboard.is_persistent, true);
    assert.equal(replyKeyboard.resize_keyboard, true);
    assert.deepEqual(replyKeyboard.keyboard[0].map((button) => button.text), [
      '▶️ شروع مطالعه', '⏹ پایان مطالعه',
    ]);
    assert.match(menu.html, /<h1>🎓 پنل مدیریت مطالعه<\/h1>/);
    assert.match(menu.html, /style="success" data="menu:start"/);
    assert.match(menu.html, /style="danger" data="menu:end"/);
    assert.match(menu.html, /style="primary" data="menu:report:7"/);
    assert.match(menu.html, /style="primary" data="menu:report:30"/);
    assert.doesNotMatch(menu.html, /menu:group:/, 'private menu must not show group reports');
    assert.match(menu.html, /\/addsubject نام درس/);
    assert.match(menu.html, /\/delsubject نام درس/);
  } finally {
    stub.restore();
  }
});

test('/menu in a group includes blue group-report buttons', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(
      makeEnv(db),
      makeUpdate({ updateId: 1, chatId: -500, chatType: 'supergroup', text: '/menu@MyStudyBot' }),
      T_BEFORE,
    );
    const html = stub.sent('sendRichMessage')[0].body.rich_message.html;
    assert.equal(stub.sent('sendMessage').length, 0, 'reply keyboard is private-chat only');
    assert.match(html, /style="primary" data="menu:group:7"/);
    assert.match(html, /style="primary" data="menu:group:30"/);
  } finally {
    stub.restore();
  }
});

test('/menu falls back to a styled inline keyboard when Rich Messages are unavailable', async () => {
  const db = createTestDb();
  const stub = installFetchStub(['sendRichMessage']);
  try {
    await handleUpdate(makeEnv(db), makeUpdate({ updateId: 1, text: '/menu' }), T_BEFORE);
    const fallbackMessage = stub.sent('sendMessage').find((call) => call.body.reply_markup?.inline_keyboard);
    const markup = fallbackMessage.body.reply_markup.inline_keyboard;
    assert.equal(markup[0][0].callback_data, 'menu:start');
    assert.equal(markup[0][0].style, 'success');
    assert.equal(markup[0][1].callback_data, 'menu:end');
    assert.equal(markup[0][1].style, 'danger');
    assert.equal(markup[1][0].style, 'primary');
  } finally {
    stub.restore();
  }
});

test('shared menu timer buttons operate only on the user who pressed them', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const makeMenuCallback = (updateId, userId, data) => ({
      update_id: updateId,
      callback_query: {
        id: `menu-${updateId}`,
        from: { id: userId, first_name: `User ${userId}` },
        data,
        message: { message_id: 500, chat: { id: -500, type: 'supergroup' } },
      },
    });

    await handleUpdate(env, makeMenuCallback(1, 100, 'menu:start'), T_BEFORE);
    await handleUpdate(env, makeMenuCallback(2, 200, 'menu:start'), T_BEFORE + 1000);

    assert.ok(await dbApi.getActiveTimer(db, 100));
    assert.ok(await dbApi.getActiveTimer(db, 200));

    await handleUpdate(env, makeMenuCallback(3, 100, 'menu:end'), T_BEFORE + 60000);
    assert.equal(await dbApi.getActiveTimer(db, 100), null);
    assert.ok(await dbApi.getActiveTimer(db, 200), 'the second member timer must remain active');

    const user100Sessions = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
    const user200Sessions = await dbApi.listSessionsForDate(db, 200, '2025-12-01');
    assert.equal(user100Sessions.length, 1);
    assert.equal(user200Sessions.length, 0);
    assert.equal(stub.sent('answerCallbackQuery').length, 3);
  } finally {
    stub.restore();
  }
});

test('menu group-report callback sends a group report and is rejected in private chat', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const groupCallback = {
      update_id: 1,
      callback_query: {
        id: 'menu-group',
        from: { id: 100, first_name: 'Ali' },
        data: 'menu:group:7',
        message: { message_id: 501, chat: { id: -500, type: 'supergroup' } },
      },
    };
    await handleUpdate(env, groupCallback, T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.match(stub.sent('sendRichMessage')[0].body.rich_message.html, /رتبه‌بندی اعضا/);

    const privateCallback = {
      update_id: 2,
      callback_query: {
        id: 'menu-group-private',
        from: { id: 100, first_name: 'Ali' },
        data: 'menu:group:7',
        message: { message_id: 502, chat: { id: 100, type: 'private' } },
      },
    };
    await handleUpdate(env, privateCallback, T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 1, 'private click must not create a group report');
    const privateAnswer = stub.sent('answerCallbackQuery').at(-1).body;
    assert.equal(privateAnswer.show_alert, true);
  } finally {
    stub.restore();
  }
});

test('menu personal-report callback sends a report for the button clicker', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const callback = {
      update_id: 1,
      callback_query: {
        id: 'menu-personal-report',
        from: { id: 200, first_name: 'Sara' },
        data: 'menu:report:7',
        message: { message_id: 503, chat: { id: -500, type: 'supergroup' } },
      },
    };

    await handleUpdate(env, callback, T_BEFORE);

    assert.equal(stub.sent('sendRichMessage').length, 1);
    const html = stub.sent('sendRichMessage')[0].body.rich_message.html;
    assert.match(html, /دریافت گزارش مصور HTML/);
    assert.match(html, /data="html:p:7:200:2025-12-01"/);
    assert.ok(await dbApi.getActiveTimer(db, 200) === null);
  } finally {
    stub.restore();
  }
});

// ---------------------------------------------------------------------------
// Command flows (private chat)
// ---------------------------------------------------------------------------

test('/start registers the user and replies with instructions', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const handled = await handleUpdate(env, makeUpdate({ updateId: 1, text: '/start' }), T_BEFORE);
    assert.equal(handled, true);
    assert.equal(stub.sent('sendMessage').length, 1);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.ok(stub.sent('sendMessage')[0].body.reply_markup.keyboard, 'persistent keyboard should be attached');
    assert.match(stub.sent('sendRichMessage')[0].body.rich_message.html, /سلام .*! 👋/);

    const user = await db.prepare('SELECT telegram_id, private_chat FROM users WHERE telegram_id = 100').first();
    assert.ok(user);
    assert.equal(user.private_chat, 1);
  } finally {
    stub.restore();
  }
});

test('private keyboard help and full-menu buttons do not resend the keyboard activation message', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/start' }), T_BEFORE);
    assert.equal(stub.sent('sendMessage').length, 1);

    await handleUpdate(env, makeUpdate({ updateId: 2, text: '❔ راهنما' }), T_BEFORE + 1000);
    await handleUpdate(env, makeUpdate({ updateId: 3, text: '🎓 منوی کامل' }), T_BEFORE + 2000);

    assert.equal(stub.sent('sendMessage').length, 1, 'keyboard actions should not create duplicate activation notices');
    assert.equal(stub.sent('sendRichMessage').length, 3);
  } finally {
    stub.restore();
  }
});

test('private reply-keyboard start and stop buttons run the normal timer commands', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/start' }), T_BEFORE);

    await handleUpdate(
      env,
      makeUpdate({ updateId: 2, text: '▶️ شروع مطالعه' }),
      T_BEFORE + 1000,
    );
    assert.ok(await dbApi.getActiveTimer(db, 100), "start button should create the user timer");

    await handleUpdate(
      env,
      makeUpdate({ updateId: 3, text: '⏹ پایان مطالعه' }),
      T_BEFORE + 61000,
    );
    assert.equal(await dbApi.getActiveTimer(db, 100), null, "stop button should finish the user timer");
    const sessions = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
    assert.equal(sessions.length, 1);
  } finally {
    stub.restore();
  }
});

test('addsubject / subjects / delsubject round-trip, with Persian names and spaces', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/addsubject علوم تجربی' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/addsubject Physics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 3, text: '/subjects' }), T_BEFORE);

    const listCall = stub.calls[2].url;
    assert.ok(listCall.includes('sendMessage'));

    const subjects = await dbApi.listSubjects(db, 100);
    assert.equal(subjects.length, 2);
    assert.deepEqual(subjects.map((s) => s.name).sort(), ['Physics', 'علوم تجربی']);

    // Duplicate (case-insensitive, Arabic variant) is rejected.
    await handleUpdate(env, makeUpdate({ updateId: 4, text: '/addsubject PHYSICS' }), T_BEFORE);
    assert.equal(await dbApi.countSubjects(db, 100), 2);

    // Delete with a Persian-variant spelling still matches.
    await handleUpdate(env, makeUpdate({ updateId: 5, text: '/delsubject علوم تجربی' }), T_BEFORE);
    assert.equal(await dbApi.countSubjects(db, 100), 1);

    // Deleting a missing subject lists the remaining subjects.
    await handleUpdate(env, makeUpdate({ updateId: 6, text: '/delsubject Chemistry' }), T_BEFORE);
    const delReply = await dbApi.findSubject(db, 100, 'physics');
    assert.ok(delReply, 'physics should still exist');
  } finally {
    stub.restore();
  }
});

test('/s with an invalid subject shows an error and lists subjects', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/addsubject Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/s Nope' }), T_BEFORE);

    const subjects = await dbApi.listSubjects(db, 100);
    assert.equal(subjects.length, 1);
    assert.equal(await dbApi.getActiveTimer(db, 100), null, 'no timer must be started');
    assert.equal(stub.calls.length, 2); // addsubject reply + error reply
  } finally {
    stub.restore();
  }
});

test('full /s -> /s switch -> /p cycle with durations (stop after midnight splits)', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/addsubject Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/addsubject physics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 3, text: '/s Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 4, text: '/s Physics' }), T_BEFORE + 10 * 60000);
    // 20:35 UTC = 00:05 Tehran: the Physics session started 23:55 crosses
    // midnight, so closeTimer must split it 5 min + 5 min.
    await handleUpdate(env, makeUpdate({ updateId: 5, text: '/p' }), T_BEFORE + 20 * 60000);

    const day1 = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
    const day2 = await dbApi.listSessionsForDate(db, 100, '2025-12-02');
    assert.equal(day1.length, 2);
    const byName1 = Object.fromEntries(day1.map((s) => [s.norm_name, s.duration_s]));
    assert.equal(byName1['mathematics'], 600);
    assert.equal(byName1['physics'], 300, 'pre-midnight half of the split session');
    assert.equal(day2.length, 1);
    assert.equal(day2[0].norm_name, 'physics');
    assert.equal(day2[0].duration_s, 300, 'post-midnight half of the split session');
    assert.equal(await dbApi.getActiveTimer(db, 100), null);

    // /p again -> friendly "no timer" reply
    await handleUpdate(env, makeUpdate({ updateId: 6, text: '/p' }), T_BEFORE + 25 * 60000);
    assert.equal(stub.sent('sendMessage').length, 6);
  } finally {
    stub.restore();
  }
});

test('/s without subject uses the default bucket', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/s' }), T_BEFORE);
    const timer = await dbApi.getActiveTimer(db, 100);
    assert.equal(timer.subject_id, null);
    assert.equal(timer.subject_name, 'بدون درس مشخص');
  } finally {
    stub.restore();
  }
});

test('deleted subject keeps historical sessions intact', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/addsubject Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/s Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 3, text: '/p' }), T_BEFORE + 600000);
    await handleUpdate(env, makeUpdate({ updateId: 4, text: '/delsubject Mathematics' }), T_BEFORE + 700000);

    const sessions = await dbApi.listSessionsForDate(db, 100, '2025-12-01');
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].subject_name, 'Mathematics', 'snapshot name survives deletion');
    assert.equal(await dbApi.countSubjects(db, 100), 0);
  } finally {
    stub.restore();
  }
});

test('/report previews only the requesting user as a rich message with an HTML button', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/addsubject Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/s Mathematics' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 3, text: '/p' }), T_BEFORE + 600000);
    await handleUpdate(env, makeUpdate({ updateId: 4, text: '/report' }), T_BEFORE + 700000);
    await handleUpdate(env, makeUpdate({ updateId: 5, userId: 200, text: '/report' }), T_BEFORE + 700000);

    assert.ok(stub.calls[3].url.includes('sendRichMessage'));
    assert.ok(stub.calls[4].url.includes('sendRichMessage'));
    assert.match(stub.calls[3].body.rich_message.html, /<h1>/);
    assert.match(stub.calls[3].body.rich_message.html, /<table/);
    assert.match(stub.calls[3].body.rich_message.html, /دریافت گزارش مصور HTML/);
    assert.equal(stub.sent('sendDocument').length, 0);
  } finally {
    stub.restore();
  }
});

test('Rich Message API failure falls back to a compact message with the same HTML button', async () => {
  const db = createTestDb();
  const stub = installFetchStub(['sendRichMessage']);
  try {
    await handleUpdate(makeEnv(db), makeUpdate({ updateId: 1, text: '/report' }), T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.equal(stub.sent('sendMessage').length, 1);
    const markup = stub.sent('sendMessage')[0].body.reply_markup;
    assert.equal(markup.inline_keyboard[0][0].callback_data, 'html:p:1:100:2025-12-01');
  } finally {
    stub.restore();
  }
});

test('personal HTML report button cannot be used by another group member', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const update = {
      update_id: 55,
      callback_query: {
        id: 'callback-55',
        from: { id: 200 },
        data: 'html:p:1:100:2025-12-01',
        message: { chat: { id: -500, type: 'supergroup' } },
      },
    };
    await handleUpdate(makeEnv(db), update, T_BEFORE);
    assert.equal(stub.sent('answerCallbackQuery').length, 1);
    assert.equal(stub.sent('sendDocument').length, 0);
  } finally {
    stub.restore();
  }
});

test('/report 7 accepts a period and rejects invalid day counts', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/report 7' }), T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/report 0' }), T_BEFORE);
    assert.ok(stub.sent('sendMessage').at(-1).body.text.includes('تعداد روز معتبر نیست'));
  } finally {
    stub.restore();
  }
});

test('/report_all 7 sends a rich group report with rankings', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await dbApi.ensureUser(db, 100, 'Ali', false, T_BEFORE);
    await dbApi.insertSession(db, {
      userId: 100, subjectId: null, subjectName: 'Mathematics', normName: 'mathematics',
      startedAt: T_BEFORE, endedAt: T_BEFORE + 600000, durationS: 600,
      studyDate: '2025-12-01', createdAt: T_BEFORE + 600000, chatId: -500,
    });
    await handleUpdate(
      env,
      makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/report_all 7' }),
      T_BEFORE + 700000,
    );
    assert.equal(stub.sent('sendRichMessage').length, 1);
    const html = stub.sent('sendRichMessage')[0].body.rich_message.html;
    assert.match(html, /رتبه‌بندی اعضا/);
    assert.match(html, /رتبه‌بندی درس‌به‌درس/);
    assert.match(html, /<details>/);
    assert.equal(stub.sent('sendDocument').length, 0);
  } finally {
    stub.restore();
  }
});

test('stopping a group timer restores the member tag that existed before studying', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  stub.setMemberTag(-500, 100, 'ممد');
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s' }), T_BEFORE);
    const active = await dbApi.getActiveTimer(db, 100);
    assert.equal(active.member_tag_backup, 'ممد');
    assert.equal(stub.getMemberTag(-500, 100), '(داره می‌خونه)');

    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: -500, chatType: 'supergroup', text: '/p' }), T_BEFORE + 600000);
    const tagCalls = stub.sent('setChatMemberTag');
    assert.equal(tagCalls.length, 2);
    assert.equal(tagCalls[0].body.tag, '(داره می‌خونه)');
    assert.equal(tagCalls[1].body.tag, 'ممد');
    assert.equal(stub.getMemberTag(-500, 100), 'ممد');
  } finally {
    stub.restore();
  }
});

test('stopping a group timer restores an originally empty member tag', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: -500, chatType: 'supergroup', text: '/p' }), T_BEFORE + 600000);
    assert.equal(stub.getMemberTag(-500, 100), '');
    assert.deepEqual(stub.sent('setChatMemberTag').map((call) => call.body.tag), ['(داره می‌خونه)', '']);
  } finally {
    stub.restore();
  }
});

test('restarting in the same group carries the original member tag backup forward', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  stub.setMemberTag(-500, 100, 'ممد');
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s' }), T_BEFORE + 300000);
    const active = await dbApi.getActiveTimer(db, 100);
    assert.equal(active.member_tag_backup, 'ممد');
    await handleUpdate(env, makeUpdate({ updateId: 3, userId: 100, chatId: -500, chatType: 'supergroup', text: '/p' }), T_BEFORE + 600000);
    assert.equal(stub.getMemberTag(-500, 100), 'ممد');
  } finally {
    stub.restore();
  }
});

test('stopping does not overwrite a member tag changed manually during the timer', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  stub.setMemberTag(-500, 100, 'ممد');
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s' }), T_BEFORE);
    stub.setMemberTag(-500, 100, 'لقب جدید');
    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: -500, chatType: 'supergroup', text: '/p' }), T_BEFORE + 600000);
    assert.equal(stub.getMemberTag(-500, 100), 'لقب جدید');
    assert.equal(stub.sent('setChatMemberTag').length, 1);
  } finally {
    stub.restore();
  }
});

test('starting in another chat restores the previous group tag without breaking the timer', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  stub.setMemberTag(-500, 100, 'ممد');
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: 100, chatType: 'private', text: '/s' }), T_BEFORE + 600000);
    const timer = await dbApi.getActiveTimer(db, 100);
    assert.equal(timer.chat_id, 100);
    assert.equal(stub.getMemberTag(-500, 100), 'ممد');
    assert.equal(stub.sent('setChatMemberTag').length, 2);
    assert.equal(stub.sent('setChatMemberTag')[1].body.tag, 'ممد');
  } finally {
    stub.restore();
  }
});

test('HTML report callback appends the generated HTML document to the same Rich Message', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  const fetchWithStub = globalThis.fetch;
  let editedRichMessage = null;
  let uploadedReport = null;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/editMessageText') && init?.body instanceof FormData) {
      editedRichMessage = JSON.parse(init.body.get('rich_message'));
      uploadedReport = init.body.get('report');
    }
    return fetchWithStub(url, init);
  };

  try {
    const env = makeEnv(db);
    await dbApi.insertSession(db, {
      userId: 100, subjectId: null, subjectName: 'Mathematics', normName: 'mathematics',
      startedAt: T_BEFORE, endedAt: T_BEFORE + 600000, durationS: 600,
      studyDate: '2025-12-01', createdAt: T_BEFORE + 600000, chatId: null,
    });
    const callbackUpdate = {
      update_id: 50,
      callback_query: {
        id: 'callback-50',
        from: { id: 100 },
        data: 'html:p:1:100:2025-12-01',
        message: {
          message_id: 321,
          chat: { id: 100, type: 'private' },
          rich_message: {
            is_rtl: true,
            blocks: [
              { type: 'heading', text: 'گزارش مطالعه' },
              { type: 'buttons', buttons: [{ text: 'دریافت گزارش مصور HTML' }] },
            ],
          },
        },
      },
    };

    await handleUpdate(env, callbackUpdate, T_BEFORE + 700000);

    assert.equal(stub.sent('answerCallbackQuery').length, 1);
    assert.ok(stub.calls.some((call) => call.url.includes('/editMessageText')));
    assert.equal(stub.sent('sendDocument').length, 0);
    assert.equal(stub.sent('sendRichMessage').length, 0);
    assert.equal(editedRichMessage.is_rtl, true);
    assert.deepEqual(
      editedRichMessage.blocks.map((block) => block.type),
      ['heading', 'divider', 'heading', 'paragraph', 'document'],
    );
    assert.equal(editedRichMessage.blocks.at(-3).text, '📊 گزارش تصویری مطالعه');
    assert.equal(editedRichMessage.blocks.at(-2).text, 'نسخهٔ کامل گزارش در قالب فایل HTML');
    assert.deepEqual(editedRichMessage.blocks.at(-1).document, {
      type: 'document',
      media: 'attach://report',
    });
    assert.match(uploadedReport.name, /\.html$/);
    assert.equal(uploadedReport.type, 'text/html; charset=utf-8');
    assert.ok(uploadedReport.size > 0);
  } finally {
    globalThis.fetch = fetchWithStub;
    stub.restore();
  }
});

test('compact-message HTML button is removed and its file is sent as a reply', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const callbackUpdate = {
      update_id: 51,
      callback_query: {
        id: 'callback-51',
        from: { id: 100 },
        data: 'html:p:1:100:2025-12-01',
        message: {
          message_id: 322,
          text: 'گزارش مطالعه',
          chat: { id: 100, type: 'private' },
          reply_markup: { inline_keyboard: [[{ text: 'دریافت گزارش مصور HTML' }]] },
        },
      },
    };

    await handleUpdate(env, callbackUpdate, T_BEFORE + 700000);

    assert.ok(stub.calls.some((call) => call.url.includes('/editMessageReplyMarkup')));
    assert.equal(stub.sent('sendDocument').length, 1);
    assert.match(stub.sent('sendDocument')[0].body.filename, /\.html$/);
  } finally {
    stub.restore();
  }
});

// ---------------------------------------------------------------------------
// Group behavior
// ---------------------------------------------------------------------------

test('group command with @bot username works and replies in the group', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(
      env,
      makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s@MyStudyBot' }),
      T_BEFORE,
    );
    const timer = await dbApi.getActiveTimer(db, 100);
    assert.ok(timer, 'group timer started');
    assert.ok(stub.calls.some((call) => call.method === 'setChatMemberTag' && call.body.tag === '(داره می‌خونه)'));
    assert.ok(stub.calls.some((call) => call.method === 'sendMessage'));
    // private_chat must remain 0: the user never /started in private
    const user = await db.prepare('SELECT private_chat FROM users WHERE telegram_id = 100').first();
    assert.equal(user.private_chat, 0);
  } finally {
    stub.restore();
  }
});

test('group non-command messages are ignored silently', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: 'hi everyone' }), T_BEFORE);
    assert.equal(stub.calls.length, 0);
    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: -500, chatType: 'supergroup', text: '/unknowncmd x' }), T_BEFORE);
    assert.equal(stub.calls.length, 0, 'unknown commands stay silent in groups');
  } finally {
    stub.restore();
  }
});


test('/who lists only members currently studying in this group and shows the current timer duration', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const groupId = -500;
    const otherGroupId = -600;
    await dbApi.insertSubject(db, 100, 'Mathematics', 'mathematics', T_BEFORE);
    await dbApi.insertSubject(db, 100, 'Physics', 'physics', T_BEFORE);
    await dbApi.insertSubject(db, 200, 'Geometry', 'geometry', T_BEFORE);
    await dbApi.insertSubject(db, 300, 'Chemistry', 'chemistry', T_BEFORE);

    // User 100 studies for two hours, stops, then starts a new turn.
    await handleUpdate(env, makeUpdate({ updateId: 1, userId: 100, chatId: groupId, chatType: 'supergroup', text: '/s Mathematics', firstName: 'Ali' }), T_BEFORE);
    await splitTimersAtBoundary(db, T_MIDNIGHT, '2025-12-01');
    await handleUpdate(env, makeUpdate({ updateId: 2, userId: 100, chatId: groupId, chatType: 'supergroup', text: '/p', firstName: 'Ali' }), T_BEFORE + 2 * 60 * 60 * 1000);
    await handleUpdate(env, makeUpdate({ updateId: 3, userId: 100, chatId: groupId, chatType: 'supergroup', text: '/s Physics', firstName: 'Ali' }), T_BEFORE + 2 * 60 * 60 * 1000 + 10 * 60 * 1000);

    await handleUpdate(env, makeUpdate({ updateId: 4, userId: 200, chatId: groupId, chatType: 'supergroup', text: '/s Geometry', firstName: 'Sara' }), T_BEFORE + 2 * 60 * 60 * 1000 + 20 * 60 * 1000);
    await handleUpdate(env, makeUpdate({ updateId: 5, userId: 300, chatId: otherGroupId, chatType: 'supergroup', text: '/s Chemistry', firstName: 'Reza' }), T_BEFORE + 2 * 60 * 60 * 1000 + 25 * 60 * 1000);

    await handleUpdate(
      env,
      makeUpdate({ updateId: 6, userId: 999, chatId: groupId, chatType: 'supergroup', text: '/who' }),
      T_BEFORE + 3 * 60 * 60 * 1000 + 10 * 60 * 1000,
    );

    const reply = stub.sent('sendMessage').at(-1).body.text;
    assert.match(reply, /Ali/);
    assert.match(reply, /Sara/);
    assert.match(reply, /Physics/);
    assert.match(reply, /Geometry/);
    assert.match(reply, /۱ ساعت/, 'Ali should see only the new one-hour timer, not the previous two-hour session');
    assert.match(reply, /۵۰ دقیقه/, 'Sara should see her current active timer duration');
    assert.doesNotMatch(reply, /Reza|Chemistry/, 'timers started in another group must not appear');
  } finally {
    stub.restore();
  }
});

test('/who counts the full current timer across the midnight accounting split', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(
      env,
      makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/s', firstName: 'Ali' }),
      T_BEFORE,
    );
    await splitTimersAtBoundary(db, T_MIDNIGHT, '2025-12-01');
    await handleUpdate(
      env,
      makeUpdate({ updateId: 2, userId: 999, chatId: -500, chatType: 'supergroup', text: '/who' }),
      T_MIDNIGHT + 30 * 60 * 1000,
    );

    const reply = stub.sent('sendMessage').at(-1).body.text;
    assert.match(reply, /Ali/);
    assert.match(reply, /۴۵ دقیقه/, 'displayed duration includes the 15 minutes before midnight');
  } finally {
    stub.restore();
  }
});

test('/who is restricted to group chats', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(makeEnv(db), makeUpdate({ updateId: 1, text: '/who' }), T_BEFORE);
    assert.match(stub.sent('sendMessage')[0].body.text, /فقط داخل گروه/);
  } finally {
    stub.restore();
  }
});

test('/help sends a structured Rich Message with a bulleted command list and notes', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(makeEnv(db), makeUpdate({ updateId: 1, text: '/help' }), T_BEFORE);
    const html = stub.sent('sendRichMessage')[0].body.rich_message.html;
    assert.match(html, /<h1>📚 ربات تایمر مطالعه<\/h1>/);
    assert.match(html, /<h2>دستورها<\/h2>/);
    assert.match(html, /<ul>/);
    assert.match(html, /<li><b>\/addsubject نام درس<\/b> — ثبت درس جدید<\/li>/);
    assert.match(html, /<b>\/who<\/b>/);
    assert.match(html, /<h2>نکات مهم<\/h2>/);
    assert.match(html, /هر شب ساعت ۰۰:۰۰/);
    assert.match(html, /<code>\/s@YourBotUsername<\/code>/);
  } finally {
    stub.restore();
  }
});

// ---------------------------------------------------------------------------
// Duplicate Telegram updates
// ---------------------------------------------------------------------------

test('duplicate update_id is processed only once', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    const update = makeUpdate({ updateId: 42, text: '/help' });
    await handleUpdate(env, update, T_BEFORE);
    await handleUpdate(env, update, T_BEFORE);
    await handleUpdate(env, update, T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 1, 'exactly one Rich Message reply for the duplicate delivery');
    assert.equal(await dbApi.claimDailyReport(db, 999, '9999-09-09', 0), true); // sanity: db usable
  } finally {
    stub.restore();
  }
});

test('different updates from the same user are each processed', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/help' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/help' }), T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 2);
  } finally {
    stub.restore();
  }
});

// ---------------------------------------------------------------------------
// Worker routing (webhook auth + health)
// ---------------------------------------------------------------------------

test('webhook rejects requests with a wrong secret header', async () => {
  const worker = (await import('../src/index.js')).default;
  const db = createTestDb();
  const req = new Request('https://bot.example.com/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': 'wrong-secret', 'content-type': 'application/json' },
    body: JSON.stringify({ update_id: 1 }),
  });
  const res = await worker.fetch(req, makeEnv(db));
  assert.equal(res.status, 403);
});

test('GET /health returns ok and database status', async () => {
  const worker = (await import('../src/index.js')).default;
  const db = createTestDb();
  const res = await worker.fetch(new Request('https://bot.example.com/health'), makeEnv(db));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.db, true);
  assert.equal(body.time_zone, TZ);
});
