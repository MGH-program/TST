import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createTestDb, installFetchStub, makeEnv, makeUpdate, T_BEFORE } from './helpers.js';
import { handleUpdate } from '../src/commands.js';
import * as dbApi from '../src/database.js';
import { buildThemePreviewHtml } from '../src/theme.js';
import { buildThemeCss, getThemePalette } from '../src/theme-presets.js';
import { buildReportHtml } from '../src/report-html.js';
import { buildExamReportHtml } from '../src/exam-report-html.js';

function themeCallback(updateId, userId, data, chatId = userId) {
  return {
    update_id: updateId,
    callback_query: {
      id: `theme-${updateId}`,
      from: { id: userId, first_name: `User ${userId}` },
      data,
      message: { message_id: 700 + updateId, chat: { id: chatId, type: 'private' } },
    },
  };
}

test('theme preferences default to the original appearance and remain isolated per user', async () => {
  const db = createTestDb();
  assert.deepEqual(await dbApi.getUserThemePreferences(db, 100), { theme: 'current', mode: 'dark' });

  await dbApi.setUserThemePreferences(db, 100, 'graphite', 'light', T_BEFORE);
  assert.deepEqual(await dbApi.getUserThemePreferences(db, 100), { theme: 'graphite', mode: 'light' });
  assert.deepEqual(await dbApi.getUserThemePreferences(db, 200), { theme: 'current', mode: 'dark' });
});

test('/theme sends an offline preview and five theme plus two mode buttons', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(makeEnv(db), makeUpdate({ updateId: 1, text: '/theme' }), T_BEFORE);

    const document = stub.sent('sendDocument').find((call) => call.body.filename === 'theme-preview.html');
    assert.ok(document, 'theme-preview.html must be sent');
    assert.match(document.body.content, /data-theme-choice="current"/);
    assert.match(document.body.content, /data-theme-choice="midnight_blue"/);
    assert.match(document.body.content, /data-theme-choice="deep_teal"/);
    assert.match(document.body.content, /data-theme-choice="graphite"/);
    assert.match(document.body.content, /data-theme-choice="clean_light"/);
    assert.match(document.body.content, /data-mode-choice="dark"/);
    assert.match(document.body.content, /data-mode-choice="light"/);
    assert.match(document.body.content, /const themeSwatches =/);
    assert.match(document.body.content, /نمونه جدول آزمون‌ها/);
    assert.doesNotMatch(document.body.content, /(?:src|href)\s*=\s*['\"]https?:\/\//i, 'preview must not load remote resources');
    assert.doesNotMatch(document.body.content, /url\(\s*['\"]?https?:\/\//i, 'preview must not load remote CSS assets');
    assert.doesNotMatch(document.body.content, /fonts\.googleapis\.com|fonts\.gstatic\.com/);

    const settings = stub.sent('sendMessage').find((call) => call.body.reply_markup?.inline_keyboard);
    assert.ok(settings);
    const buttons = settings.body.reply_markup.inline_keyboard.flat();
    assert.equal(buttons.filter((button) => button.callback_data.startsWith('theme:t:')).length, 5);
    assert.equal(buttons.filter((button) => button.callback_data.startsWith('theme:m:')).length, 2);
    assert.ok(buttons.some((button) => button.text.includes('حالت فعلی') && button.text.startsWith('✓')));
  } finally {
    stub.restore();
  }
});

test('/theme is restricted to private chats', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    await handleUpdate(
      makeEnv(db),
      makeUpdate({ updateId: 1, chatId: -500, chatType: 'supergroup', text: '/theme@MyStudyBot' }),
      T_BEFORE,
    );
    assert.equal(stub.sent('sendDocument').length, 0);
    assert.equal(stub.sent('sendMessage').length, 1);
    assert.match(stub.sent('sendMessage')[0].body.text, /گفت‌وگوی خصوصی/);
  } finally {
    stub.restore();
  }
});

test('theme callbacks persist theme and day/night mode and refresh the keyboard', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, themeCallback(1, 100, 'theme:t:100:graphite'), T_BEFORE);
    assert.deepEqual(await dbApi.getUserThemePreferences(db, 100), { theme: 'graphite', mode: 'dark' });

    await handleUpdate(env, themeCallback(2, 100, 'theme:m:100:light'), T_BEFORE + 1000);
    assert.deepEqual(await dbApi.getUserThemePreferences(db, 100), { theme: 'graphite', mode: 'light' });
    assert.deepEqual(await dbApi.getUserThemePreferences(db, 200), { theme: 'current', mode: 'dark' });

    const edits = stub.sent('editMessageReplyMarkup');
    assert.equal(edits.length, 2);
    const markup = edits.at(-1).body.reply_markup.inline_keyboard.flat();
    assert.ok(markup.some((button) => button.text.startsWith('✓ Graphite')));
    assert.ok(markup.some((button) => button.text.startsWith('✓ ☀️ حالت روز')));
  } finally {
    stub.restore();
  }
});

test('theme callbacks cannot be changed by another account or from a group', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, themeCallback(1, 200, 'theme:t:100:graphite', 200), T_BEFORE);
    assert.deepEqual(await dbApi.getUserThemePreferences(db, 100), { theme: 'current', mode: 'dark' });

    const group = themeCallback(2, 100, 'theme:t:100:graphite', -500);
    group.callback_query.message.chat.type = 'supergroup';
    await handleUpdate(env, group, T_BEFORE + 1000);
    assert.deepEqual(await dbApi.getUserThemePreferences(db, 100), { theme: 'current', mode: 'dark' });
    assert.equal(stub.sent('answerCallbackQuery').length, 2);
    assert.equal(stub.sent('editMessageReplyMarkup').length, 0);
  } finally {
    stub.restore();
  }
});

test('help and private menu expose the theme feature', async () => {
  const db = createTestDb();
  const stub = installFetchStub();
  try {
    const env = makeEnv(db);
    await handleUpdate(env, makeUpdate({ updateId: 1, text: '/help' }), T_BEFORE);
    await handleUpdate(env, makeUpdate({ updateId: 2, text: '/menu' }), T_BEFORE + 1000);
    const help = stub.sent('sendRichMessage')[0].body.rich_message.html;
    const menu = stub.sent('sendRichMessage')[1].body.rich_message.html;
    assert.match(help, /<b>\/theme<\/b>/);
    assert.match(menu, /data="menu:theme"/);

    await handleUpdate(env, {
      update_id: 3,
      callback_query: {
        id: 'menu-theme-open',
        from: { id: 100, first_name: 'Ali' },
        data: 'menu:theme',
        message: { message_id: 800, chat: { id: 100, type: 'private' } },
      },
    }, T_BEFORE + 2000);
    assert.equal(stub.sent('sendDocument').length, 1);
    assert.ok(stub.sent('sendMessage').some((call) => call.body.reply_markup?.inline_keyboard));
  } finally {
    stub.restore();
  }
});

test('study report renderer applies the selected theme and light mode', () => {
  const html = buildReportHtml({
    title: 'گزارش آزمایشی',
    periodLabel: '۷ روز اخیر',
    daily: [{ label: 'شنبه', seconds: 3600 }],
    subjects: [{ name: 'ریاضی', seconds: 3600 }],
    themePreferences: { theme: 'midnight_blue', mode: 'light' },
  });
  assert.match(html, /data-theme="midnight_blue" data-mode="light"/);
  assert.match(html, /<meta name="color-scheme" content="light">/);
  assert.match(html, /--bg:#DCE8FF/);
  assert.match(html, /backdrop-filter:var\(--panel-backdrop-filter/);
});

test('exam report uses the same theme tokens as study reports', () => {
  const html = buildExamReportHtml({
    seriesName: 'آزمایشی',
    exams: [{ id: 1, exam_date: '2026-01-01' }],
    scoreReport: { totals: [{ exam_date: '2026-01-01', total_score: 6500 }], subjects: [] },
    themePreferences: { theme: 'deep_teal', mode: 'dark' },
  });
  assert.match(html, /data-theme="deep_teal" data-mode="dark"/);
  assert.match(html, /--bg:#071d1c/);
  assert.match(html, /--panel-radius:6px/);
});

test('theme preview builder exposes all ten theme/mode combinations', () => {
  const html = buildThemePreviewHtml({ theme: 'clean_light', mode: 'light' }, T_BEFORE);
  assert.match(html, /data-theme="clean_light" data-mode="light"/);
  for (const theme of ['current', 'midnight_blue', 'deep_teal', 'graphite', 'clean_light']) {
    for (const mode of ['dark', 'light']) {
      assert.match(html, new RegExp(`data-theme=\\"${theme}\\"\\]\\[data-mode=\\"${mode}\\"`));
    }
  }
  assert.doesNotMatch(html, /(?:src|href)\s*=\s*['\"]https?:\/\//i);
  assert.doesNotMatch(html, /url\(\s*['\"]?https?:\/\//i);
});


test('Midnight Blue uses vivid high-contrast colors and a subtle blur on every card type', () => {
  for (const mode of ['dark', 'light']) {
    const palette = getThemePalette({ theme: 'midnight_blue', mode });
    const css = buildThemeCss({ theme: 'midnight_blue', mode });
    assert.equal(palette.blur, '8px');
    assert.notEqual(palette.accent.toLowerCase(), '#8298ff');
    assert.match(palette.cyan, /^#[0-9a-f]{6}$/i);
    assert.match(css, /\.metric-main,\.panel,\.chart-block\{[^}]*backdrop-filter:var\(--panel-backdrop-filter/);
    assert.match(css, /--panel-backdrop-filter:blur\(8px\)/);
  }
});

test('Graphite and Clean Light retain distinct card fills and colored top strips in both modes', () => {
  for (const theme of ['graphite', 'clean_light']) {
    for (const mode of ['dark', 'light']) {
      const palette = getThemePalette({ theme, mode });
      const css = buildThemeCss({ theme, mode });
      assert.ok(palette.cardStripHeight === '3px' || palette.cardStripHeight === '4px');
      assert.notEqual(palette.panelBg, palette.panelBgAlt);
      assert.notEqual(palette.metricBg1, palette.metricBg2);
      assert.match(css, /--card-strip-height:(?:3|4)px/);
      assert.match(css, /\.metric-main::before,\.panel::before,\.chart-block::before/);
      assert.match(css, /\.charts-grid>\.panel:nth-child\(1\)/);
    }
  }
});

test('theme preferences are included in the future D1-to-Telegram migration pipeline', () => {
  const read = (relativePath) => readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');
  const exporter = read('../scripts/prepare-d1-import.py');
  const importer = read('../tgcloud/tasks/importBatch.js');
  const verifier = read('../tgcloud/tasks/migrationVerify.js');
  const targetSchema = read('../tgcloud/schema.js');

  assert.match(exporter, /"user_theme_preferences": \["user_id", "theme", "color_mode", "updated_at"\]/);
  assert.match(importer, /user_theme_preferences: \{ columns: \['user_id', 'theme', 'color_mode', 'updated_at'\], key: \['user_id'\] \}/);
  assert.match(verifier, /'user_theme_preferences'/);
  assert.match(targetSchema, /export const userThemePreferences = table\('user_theme_preferences'/);
});
