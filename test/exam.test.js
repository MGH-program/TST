import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createTestDb, installFetchStub, makeEnv, makeUpdate, T_BEFORE } from './helpers.js';
import * as dbApi from '../src/database.js';
import { handleUpdate } from '../src/commands.js';
import { parseExamDate, parseExamPercentage, parseExamScore } from '../src/exams.js';
import { normalizeSubjectName } from '../src/util.js';

test('exam series, duplicate names, exams and subject isolation', async () => {
  const db = createTestDb();
  await dbApi.ensureUser(db, 100, 'Ali', true, T_BEFORE);
  await dbApi.ensureUser(db, 200, 'Sara', true, T_BEFORE);

  const first = await dbApi.insertExamSeries(db, 100, 'آزمون‌های کانون', normalizeSubjectName('آزمون‌های کانون'), T_BEFORE);
  await assert.rejects(() => dbApi.insertExamSeries(db, 100, 'آزمون‌های کانون', normalizeSubjectName('آزمون‌های کانون'), T_BEFORE));
  const second = await dbApi.insertExamSeries(db, 100, 'گزینه دو', normalizeSubjectName('گزینه دو'), T_BEFORE);
  await dbApi.insertExam(db, 100, first, '1405/09/01', T_BEFORE);
  await assert.rejects(() => dbApi.insertExam(db, 100, first, '1405/09/01', T_BEFORE));

  await dbApi.insertExamSubject(db, 100, first, 'ریاضی', normalizeSubjectName('ریاضی'), T_BEFORE);
  await dbApi.insertExamSubject(db, 100, second, 'فیزیک', normalizeSubjectName('فیزیک'), T_BEFORE);
  assert.deepEqual((await dbApi.listExamSubjects(db, 100, first)).map((s) => s.name), ['ریاضی']);
  assert.deepEqual((await dbApi.listExamSubjects(db, 100, second)).map((s) => s.name), ['فیزیک']);
  assert.equal((await dbApi.listExamSeries(db, 200)).length, 0);
});

test('exam score and percentage upserts, missing values and chronological reports', async () => {
  const db = createTestDb();
  await dbApi.ensureUser(db, 100, 'Ali', true, T_BEFORE);
  const series = await dbApi.insertExamSeries(db, 100, 'کانون', 'کانون', T_BEFORE);
  const early = await dbApi.insertExam(db, 100, series, '1405/09/01', T_BEFORE);
  const late = await dbApi.insertExam(db, 100, series, '1405/09/29', T_BEFORE);
  const math = await dbApi.insertExamSubject(db, 100, series, 'ریاضی', 'ریاضی', T_BEFORE);
  const physics = await dbApi.insertExamSubject(db, 100, series, 'فیزیک', 'فیزیک', T_BEFORE);

  await dbApi.upsertExamTotalScore(db, 100, series, early, 6200, T_BEFORE);
  await dbApi.upsertExamTotalScore(db, 100, series, early, 6300, T_BEFORE + 1);
  await dbApi.upsertExamSubjectScore(db, 100, series, late, math, 7000, T_BEFORE);
  await dbApi.upsertExamSubjectScore(db, 100, series, early, math, 6100, T_BEFORE);
  await dbApi.upsertExamSubjectScore(db, 100, series, late, physics, 6500, T_BEFORE);
  await dbApi.upsertExamSubjectPercentage(db, 100, series, early, math, 45, T_BEFORE);
  await dbApi.upsertExamSubjectPercentage(db, 100, series, early, math, 50, T_BEFORE + 1);

  assert.equal(Number((await dbApi.getExamTotalScore(db, 100, early)).score), 6300);
  assert.equal(Number((await dbApi.getExamSubjectPercentage(db, 100, early, math)).percentage), 50);

  const scoreReport = await dbApi.listExamScoreReport(db, 100, series);
  assert.deepEqual(scoreReport.totals.map((row) => row.exam_date), ['1405/09/01', '1405/09/29']);
  assert.equal(scoreReport.totals[1].total_score, null);
  assert.equal(scoreReport.subjects.filter((row) => row.subject_name === 'ریاضی').length, 2);

  const pctReport = await dbApi.listExamPercentageReport(db, 100, series);
  assert.equal(pctReport.find((row) => row.exam_id === early && row.subject_id === physics)?.percentage, null);
});

test('exam date, score and percentage validation', () => {
  assert.equal(parseExamDate('1405/09/01'), '1405/09/01');
  assert.equal(parseExamDate('2025-12-31'), '2025-12-31');
  assert.equal(parseExamDate('2025-02-30'), null);
  assert.equal(parseExamDate('text'), null);
  assert.equal(parseExamScore('۶۵۰۰'), 6500);
  assert.equal(parseExamScore('abc'), null);
  assert.equal(parseExamPercentage('100'), 100);
  assert.equal(parseExamPercentage('101'), null);
  assert.equal(parseExamPercentage('-1'), null);
});

test('private exam menu uses Rich Messages and edits the same message through text input', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/exams' }), T_BEFORE);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    const messageId = stub.calls.length;
    const firstScreen = stub.sent('sendRichMessage')[0].body.rich_message.html;
    assert.match(firstScreen, /<h1>📝 بخش آزمون‌ها<\/h1>/);
    assert.match(firstScreen, /<tg-button-row/);
    assert.match(firstScreen, /exam:addseries/);

    await handleUpdate(env, {
      update_id: 2,
      callback_query: {
        id: 'exam-add-series',
        from: { id: 100, first_name: 'Ali' },
        data: 'exam:addseries',
        message: { message_id: messageId, chat: { id: 100, type: 'private' } },
      },
    }, T_BEFORE + 1000);

    assert.equal(stub.sent('sendRichMessage').length, 1, 'button click must not send a new rich message');
    assert.equal(stub.sent('editMessageText').length, 1, 'button click must edit the existing message');
    assert.equal(stub.sent('editMessageText')[0].body.message_id, messageId);
    assert.match(stub.sent('editMessageText')[0].body.rich_message.html, /نام سری آزمون جدید/);

    await handleUpdate(env, makeUpdate({ updateId: 3, text: 'آزمون‌های کانون' }), T_BEFORE + 2000);
    assert.equal(stub.sent('sendRichMessage').length, 1, 'text submission must keep using the same screen');
    assert.equal(stub.sent('editMessageText').length, 2);
    assert.match(stub.sent('editMessageText')[1].body.rich_message.html, /آزمون‌های کانون/);
    assert.equal((await dbApi.listExamSeries(db, 100)).length, 1);

    await handleUpdate(env, {
      update_id: 4,
      callback_query: {
        id: 'exam-group',
        from: { id: 100, first_name: 'Ali' },
        data: 'exam:main',
        message: { message_id: messageId, chat: { id: -500, type: 'supergroup' } },
      },
    }, T_BEFORE + 3000);
    assert.equal(stub.sent('answerCallbackQuery').at(-1).body.show_alert, true);

    await handleUpdate(env, makeUpdate({
      updateId: 5, chatId: -500, chatType: 'supergroup', text: '📝 بخش آزمون‌ها',
    }), T_BEFORE + 4000);
    assert.equal(stub.sent('sendRichMessage').length, 1, 'group chat must not open the private exam UI');
  } finally {
    stub.restore();
  }
});

test('exam score and percentage reports are Rich Message tables edited in place', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await dbApi.ensureUser(db, 100, 'Ali', true, T_BEFORE);
    const seriesId = await dbApi.insertExamSeries(db, 100, 'کانون', 'کانون', T_BEFORE);
    const examId = await dbApi.insertExam(db, 100, seriesId, '1405/09/01', T_BEFORE);
    const mathId = await dbApi.insertExamSubject(db, 100, seriesId, 'ریاضی', 'ریاضی', T_BEFORE);
    const physicsId = await dbApi.insertExamSubject(db, 100, seriesId, 'فیزیک', 'فیزیک', T_BEFORE);
    await dbApi.upsertExamTotalScore(db, 100, seriesId, examId, 6400, T_BEFORE);
    await dbApi.upsertExamSubjectScore(db, 100, seriesId, examId, mathId, 6700, T_BEFORE);
    await dbApi.upsertExamSubjectPercentage(db, 100, seriesId, examId, mathId, 55, T_BEFORE);
    await dbApi.upsertExamSubjectPercentage(db, 100, seriesId, examId, physicsId, 42, T_BEFORE);

    await handleUpdate(env, makeUpdate({ updateId: 10, text: '/exams' }), T_BEFORE);
    const messageId = stub.calls.length;

    await handleUpdate(env, {
      update_id: 11,
      callback_query: {
        id: 'exam-score-report',
        from: { id: 100, first_name: 'Ali' },
        data: `exam:scorereport:${seriesId}`,
        message: { message_id: messageId, chat: { id: 100, type: 'private' } },
      },
    }, T_BEFORE + 1000);
    const scoreEdit = stub.sent('editMessageText').at(-1);
    assert.equal(scoreEdit.body.message_id, messageId);
    assert.match(scoreEdit.body.rich_message.html, /<table bordered compact>/);
    assert.match(scoreEdit.body.rich_message.html, /<th>تاریخ آزمون<\/th>/);
    assert.match(scoreEdit.body.rich_message.html, /<th>تراز کل<\/th>/);
    assert.match(scoreEdit.body.rich_message.html, /ریاضی/);
    assert.match(scoreEdit.body.rich_message.html, /۶۷۰۰/);

    await handleUpdate(env, {
      update_id: 12,
      callback_query: {
        id: 'exam-percent-report',
        from: { id: 100, first_name: 'Ali' },
        data: `exam:pctreport:${seriesId}`,
        message: { message_id: messageId, chat: { id: 100, type: 'private' } },
      },
    }, T_BEFORE + 2000);
    const percentageEdit = stub.sent('editMessageText').at(-1);
    assert.equal(percentageEdit.body.message_id, messageId);
    assert.match(percentageEdit.body.rich_message.html, /<table bordered compact>/);
    assert.match(percentageEdit.body.rich_message.html, /<th>ریاضی<\/th>/);
    assert.match(percentageEdit.body.rich_message.html, /۵۵٪/);
    assert.match(percentageEdit.body.rich_message.html, /فیزیک/);
    assert.equal(stub.sent('sendRichMessage').length, 1, 'report navigation must not create extra messages');
  } finally {
    stub.restore();
  }
});

test('exam data entry edits one Rich Message from date selection through save', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await dbApi.ensureUser(db, 100, 'Ali', true, T_BEFORE);
    const seriesId = await dbApi.insertExamSeries(db, 100, 'کانون', 'کانون', T_BEFORE);

    await handleUpdate(env, makeUpdate({ updateId: 20, text: '/exams' }), T_BEFORE);
    const messageId = stub.calls.length;

    const click = async (updateId, data, at = T_BEFORE + updateId * 1000) => handleUpdate(env, {
      update_id: updateId,
      callback_query: {
        id: `exam-flow-${updateId}`,
        from: { id: 100, first_name: 'Ali' },
        data,
        message: { message_id: messageId, chat: { id: 100, type: 'private' } },
      },
    }, at);

    await click(21, `exam:series:${seriesId}`);
    await click(22, `exam:add:${seriesId}`);
    await click(23, `exam:showdatemode:${seriesId}:total`);
    await click(24, `exam:newdate:${seriesId}:total`);
    await handleUpdate(env, makeUpdate({ updateId: 25, text: '۱۴۰۵/۰۹/۰۱' }), T_BEFORE + 25000);
    assert.match(stub.sent('editMessageText').at(-1).body.rich_message.html, /تراز کل/);

    await handleUpdate(env, makeUpdate({ updateId: 26, text: '۶۴۰۰' }), T_BEFORE + 26000);
    assert.match(stub.sent('editMessageText').at(-1).body.rich_message.html, /تأیید و ذخیره/);
    assert.equal(stub.sent('sendRichMessage').length, 1);

    await click(27, 'exam:save', T_BEFORE + 27000);
    const exams = await dbApi.listExams(db, 100, seriesId);
    assert.equal(exams.length, 1);
    const total = await dbApi.getExamTotalScore(db, 100, exams[0].id);
    assert.equal(Number(total.score), 6400);
    assert.equal(stub.sent('sendRichMessage').length, 1);
    assert.ok(stub.sent('editMessageText').every((call) => call.body.message_id === messageId));
    assert.match(stub.sent('editMessageText').at(-1).body.rich_message.html, /با موفقیت ذخیره شد/);
  } finally {
    stub.restore();
  }
});

test('visual report button sends a dynamic responsive HTML document with charts and complete tables', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await dbApi.ensureUser(db, 100, 'Ali', true, T_BEFORE);
    const seriesName = 'کانون <script>alert(1)</script>';
    const seriesId = await dbApi.insertExamSeries(db, 100, seriesName, normalizeSubjectName(seriesName), T_BEFORE);
    const firstExam = await dbApi.insertExam(db, 100, seriesId, '1405/09/01', T_BEFORE);
    const secondExam = await dbApi.insertExam(db, 100, seriesId, '1405/09/15', T_BEFORE);
    const mathId = await dbApi.insertExamSubject(db, 100, seriesId, 'ریاضی', normalizeSubjectName('ریاضی'), T_BEFORE);
    const physicsId = await dbApi.insertExamSubject(db, 100, seriesId, 'فیزیک', normalizeSubjectName('فیزیک'), T_BEFORE);

    await dbApi.upsertExamTotalScore(db, 100, seriesId, firstExam, 6200, T_BEFORE);
    await dbApi.upsertExamTotalScore(db, 100, seriesId, secondExam, 6800, T_BEFORE);
    await dbApi.upsertExamSubjectScore(db, 100, seriesId, firstExam, mathId, 6100, T_BEFORE);
    await dbApi.upsertExamSubjectScore(db, 100, seriesId, secondExam, mathId, 6900, T_BEFORE);
    await dbApi.upsertExamSubjectScore(db, 100, seriesId, firstExam, physicsId, 5900, T_BEFORE);
    await dbApi.upsertExamSubjectPercentage(db, 100, seriesId, firstExam, mathId, 45, T_BEFORE);
    await dbApi.upsertExamSubjectPercentage(db, 100, seriesId, secondExam, mathId, 60, T_BEFORE);
    await dbApi.upsertExamSubjectPercentage(db, 100, seriesId, firstExam, physicsId, 35, T_BEFORE);

    await handleUpdate(env, makeUpdate({ updateId: 80, text: '/exams' }), T_BEFORE);
    const messageId = stub.calls.length;

    await handleUpdate(env, {
      update_id: 81,
      callback_query: {
        id: 'exam-download-html',
        from: { id: 100, first_name: 'Ali' },
        data: `exam:visual:${seriesId}`,
        message: { message_id: messageId, chat: { id: 100, type: 'private' } },
      },
    }, T_BEFORE + 1000);

    const document = stub.sent('sendDocument').at(-1);
    assert.ok(document, 'the visual report action must send a document');
    assert.equal(document.body.filename, `yptt-exam-report-${seriesId}.html`);
    assert.equal(document.body.contentType, 'text/html; charset=utf-8');
    assert.ok(document.body.size > 10000, 'the report should contain the full HTML design');
    assert.match(document.body.content, /<html lang="fa" dir="rtl" data-theme="current" data-mode="dark">/);
    assert.match(document.body.content, /id="total-score-chart"/);
    assert.match(document.body.content, /id="subject-score-chart"/);
    assert.match(document.body.content, /id="subject-percent-chart"/);
    assert.match(document.body.content, /میانگین تراز کل/);
    assert.match(document.body.content, /۶٬۵۰۰/);
    assert.match(document.body.content, /۶٬۹۰۰/);
    assert.match(document.body.content, /۶۰٪/);
    assert.match(document.body.content, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(document.body.content, /<title>[^<]*<script>/);
    assert.equal(stub.sent('sendRichMessage').length, 1, 'the export action must not create another menu message');
    assert.equal(stub.sent('editMessageText').at(-1).body.message_id, messageId);
    assert.match(stub.sent('editMessageText').at(-1).body.rich_message.html, /فایل گزارش آماده شد/);
  } finally {
    stub.restore();
  }
});
