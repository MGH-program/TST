import test from 'node:test';
import assert from 'node:assert/strict';
import { Script } from 'node:vm';

import { calculateGarden, collectDailyStudySeconds, replayGardenProgress, renderGardenHtml } from '../src/garden.js';
import { handleUpdate } from '../src/commands.js';
import * as dbApi from '../src/database.js';
import { createTestDb, installFetchStub, makeEnv, makeUpdate, T_BEFORE, T_AFTER } from './helpers.js';

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

function totals(entries) {
  return new Map(entries);
}

test('30 lifetime study milestones complete a flower and plant the next seed', () => {
  const result = replayGardenProgress(
    totals([['2025-12-01', 300 * HOUR]]),
    '2025-12-01',
    '2025-12-01',
  );
  assert.equal(result.earnedGrowthStages, 30);
  assert.equal(result.flowers.length, 2);
  assert.equal(result.flowers[0].growthStage, 30);
  assert.equal(result.flowers[0].witherStage, 0);
  assert.equal(result.flowers[1].growthStage, 0);
});

test('a completed no-study day regresses one growth stage, but the current day is not penalized early', () => {
  const result = replayGardenProgress(
    totals([['2025-12-01', 10 * HOUR]]),
    '2025-12-01',
    '2025-12-03',
  );
  assert.equal(result.flowers.at(-1).growthStage, 0);
  assert.equal(result.flowers.at(-1).witherStage, 0);
});

test('seven no-study days after growth reaches zero remove that flower', () => {
  const result = replayGardenProgress(
    totals([['2025-12-01', 10 * HOUR]]),
    '2025-12-01',
    '2025-12-10',
  );
  assert.equal(result.flowers.length, 0);
});

test('when a newer flower dries and falls, the previous completed flower returns', () => {
  const result = replayGardenProgress(
    totals([['2025-12-01', 300 * HOUR]]),
    '2025-12-01',
    '2025-12-09',
  );
  assert.equal(result.flowers.length, 1);
  assert.equal(result.flowers[0].growthStage, 30);
  assert.equal(result.flowers[0].witherStage, 0);
});

test('a 10-hour milestone first reverses one withering step', () => {
  const result = replayGardenProgress(
    totals([
      ['2025-12-01', 10 * HOUR],
      ['2025-12-04', 10 * HOUR],
    ]),
    '2025-12-01',
    '2025-12-04',
  );
  assert.equal(result.flowers.at(-1).growthStage, 0);
  assert.equal(result.flowers.at(-1).witherStage, 0);
});

test('an active timer is split across local midnight and included live', () => {
  const daily = collectDailyStudySeconds({
    sessionDays: [],
    activeTimer: { started_at: T_BEFORE },
    nowMs: T_AFTER,
    timeZone: 'Asia/Tehran',
  });
  assert.equal(daily.get('2025-12-01'), 15 * 60);
  assert.equal(daily.get('2025-12-02'), 15 * 60);
});

test('garden HTML displays flower counts and contains no demo controls', () => {
  const nowMs = Date.UTC(2025, 11, 1, 21, 0);
  const garden = calculateGarden({
    sessionDays: [{ study_date: '2025-12-01', duration_s: 30 * 10 * HOUR }],
    activeTimer: null,
    nowMs,
    timeZone: 'Asia/Tehran',
  });
  const html = renderGardenHtml(garden, nowMs, 'Asia/Tehran');
  assert.match(html, /<strong>۲<\/strong><span>گل در باغ<\/span>/);
  assert.match(html, /گل‌های کامل: ۱/);
  assert.match(html, /Garden\.mount\(host\)/);
  assert.doesNotMatch(html, /id="plant"|id="grow"|id="wither"|Plant|Wither/);
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'garden renderer script exists');
  assert.doesNotThrow(() => new Script(script), 'embedded garden renderer is valid JavaScript');
});

test('/my_flowers sends a personal HTML document without appearing in help', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await dbApi.insertSession(db, {
      userId: 100,
      subjectId: null,
      subjectName: 'Без درس',
      normName: 'default',
      startedAt: T_BEFORE,
      endedAt: T_AFTER,
      durationS: 1800,
      studyDate: '2025-12-01',
      createdAt: T_AFTER,
      chatId: null,
    });

    await handleUpdate(
      env,
      makeUpdate({ updateId: 1, userId: 100, text: '/my_flowers', chatType: 'private', firstName: 'Ali' }),
      T_AFTER,
    );
    const uploaded = stub.sent('sendDocument')[0];
    assert.ok(uploaded, 'the HTML garden should be uploaded as a document');
    assert.equal(uploaded.body.filename, 'my-garden.html');
    assert.match(uploaded.body.contentType, /text\/html/);
    assert.match(uploaded.body.caption, /تعداد گل‌ها: ۱/);

    await handleUpdate(
      env,
      makeUpdate({ updateId: 2, userId: 100, text: '/help', chatType: 'private', firstName: 'Ali' }),
      T_AFTER + 1000,
    );
    const help = stub.sent('sendRichMessage').at(-1).body.rich_message.html;
    assert.doesNotMatch(help, /my_flowers|باغ من/);

    await handleUpdate(
      env,
      makeUpdate({ updateId: 3, userId: 100, text: '/menu', chatType: 'private', firstName: 'Ali' }),
      T_AFTER + 2000,
    );
    const menu = stub.sent('sendRichMessage').at(-1).body.rich_message.html;
    assert.doesNotMatch(menu, /my_flowers|باغ من/);
    const keyboardMessages = stub.sent('sendMessage').filter((call) => call.body?.reply_markup?.keyboard);
    assert.ok(keyboardMessages.every((call) => !JSON.stringify(call.body.reply_markup).match(/flower|باغ/i)));
  } finally {
    stub.restore();
  }
});

test('/my_flowers does not share personal progress in a group', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(
      makeEnv(db),
      makeUpdate({ updateId: 1, userId: 100, chatId: -500, chatType: 'supergroup', text: '/my_flowers' }),
      T_AFTER,
    );
    assert.equal(stub.sent('sendDocument').length, 0);
    assert.equal(stub.sent('sendMessage').length, 0, 'unknown private-only command remains silent in groups');
  } finally {
    stub.restore();
  }
});
