// Telegram update handling: command parsing, routing and Persian replies.

import * as dbApi from './database.js';
import { startStudyTimer, stopStudyTimer, NO_SUBJECT_LABEL, NO_SUBJECT_NORM } from './timer.js';
import { buildPreviewReport, buildPreviewReportForEndDate, buildGroupReport, buildGroupReportForEndDate, buildDailyReportForDate, renderReportHtml, sendReportToChat, validateReportDays } from './reports.js';
import {
  normalizeSubjectName,
  escapeHtml,
  toPersianDigits,
  localTimeStr,
  formatDurationPersian,
} from './util.js';
import { sendMessage, sendRichMessage, answerCallbackQuery, getChatMember, setChatMemberTag, editRichMessageWithDocument, editRichMessage, editMessageReplyMarkup, sendDocument } from './telegram.js';
import { calculateGarden, renderGardenHtml, buildGardenCaption } from './garden.js';
import { showExamMenu, handleExamCallback, handleExamText } from './exams.js';
import { sendThemeSettings, handleThemeCallback } from './theme.js';

const MAX_SUBJECTS = 50;
const MAX_SUBJECT_LENGTH = 64;

function buildHelpRichHtml(greeting = '') {
  const greetingHtml = greeting ? `<p>${greeting}</p><divider/>` : '';
  return `${greetingHtml}<h1>📚 ربات تایمر مطالعه</h1>` +
    '<h2>دستورها</h2>' +
    '<ul>' +
      '<li><b>/start</b> — ثبت‌نام و نمایش راهنما</li>' +
      '<li><b>/addsubject نام درس</b> — ثبت درس جدید</li>' +
      '<li><b>/subjects</b> — نمایش درس‌های من</li>' +
      '<li><b>/delsubject نام درس</b> — حذف درس</li>' +
      '<li><b>/s</b> — شروع مطالعه بدون درس مشخص</li>' +
      '<li><b>/s نام درس</b> — شروع مطالعه درس مشخص</li>' +
      '<li><b>/p</b> — پایان تایمر و ذخیره مدت</li>' +
      '<li><b>/who</b> — نمایش اعضای در حال مطالعه در همین گروه و مدت نوبت فعلی آن‌ها</li>' +
      '<li><b>/menu</b> — نمایش پنل دکمه‌ای ربات</li>' +
      '<li><b>/exams</b> — نمایش بخش آزمون‌ها در گفت‌وگوی خصوصی</li>' +
      '<li><b>/theme</b> — انتخاب پوسته و حالت شب/روز گزارش‌های HTML (خصوصی)</li>' +
      '<li><b>/report</b> — گزارش کامل امروز به‌صورت HTML</li>' +
      '<li><b>/report n</b> — گزارش شخصی n روز گذشته (حداکثر ۹۰ روز)</li>' +
      '<li><b>/report_all n</b> — گزارش گروهی n روز گذشته + رتبه‌بندی اعضا و درس‌ها</li>' +
      '<li><b>/help</b> — نمایش راهنما</li>' +
    '</ul>' +
    '<divider/>' +
    '<h2>نکات مهم</h2>' +
    '<ul>' +
      '<li>⏱ فقط یک تایمر هم‌زمان می‌توانی داشته باشی؛ با شروع تایمر جدید، تایمر قبلی ذخیره می‌شود.</li>' +
      '<li>🌙 هر شب ساعت ۰۰:۰۰ گزارش ساختارمند روزانه ارسال می‌شود؛ فایل HTML از طریق دکمه گزارش قابل دریافت است.</li>' +
      '<li>👥 در گروه‌ها دستور را با نام ربات بفرست؛ مثلاً <code>/s@YourBotUsername</code></li>' +
    '</ul>';
}

const SHORT_GROUP_HELP =
  '👋 این ربات تایمر مطالعه است. برای ثبت‌نام، ثبت درس و گزارش روزانه در پیام خصوصی /start بزن، ' +
  'سپس همین‌جا با /menu@YourBotUsername پنل دکمه‌ای را باز کن، با /s@YourBotUsername مطالعه را شروع کن یا با /who@YourBotUsername افراد در حال مطالعه را ببین.';

// Persistent reply keyboard shown in private chats. Telegram reply keyboards
// send their button labels as ordinary text messages, so the labels are mapped
// to the same internal commands used by slash commands.
const PRIVATE_REPLY_KEYBOARD = {
  keyboard: [
    [
      { text: '▶️ شروع مطالعه' },
      { text: '⏹ پایان مطالعه' },
    ],
    [
      { text: '📊 گزارش امروز' },
      { text: '📅 گزارش ۷ روزه' },
    ],
    [
      { text: '📅 گزارش ۳۰ روزه' },
      { text: '📚 درس‌های من' },
    ],
    [
      { text: '🎓 منوی کامل' },
      { text: '❔ راهنما' },
    ],
    [
      { text: '📝 بخش آزمون‌ها' },
    ],
  ],
  is_persistent: true,
  resize_keyboard: true,
  one_time_keyboard: false,
  input_field_placeholder: 'یک گزینه از منو انتخاب کن',
};

const PRIVATE_KEYBOARD_ACTIONS = new Map([
  ['▶️ شروع مطالعه', { command: 's', args: '' }],
  ['⏹ پایان مطالعه', { command: 'p', args: '' }],
  ['📊 گزارش امروز', { command: 'report', args: '' }],
  ['📅 گزارش ۷ روزه', { command: 'report', args: '7' }],
  ['📅 گزارش ۳۰ روزه', { command: 'report', args: '30' }],
  ['📚 درس‌های من', { command: 'subjects', args: '' }],
  ['🎓 منوی کامل', { command: 'menu', args: '' }],
  ['❔ راهنما', { command: 'help', args: '' }],
  ['📝 بخش آزمون‌ها', { command: 'exams', args: '' }],
]);

async function showPrivateReplyKeyboard(env, chatId) {
  try {
    await sendMessage(
      env,
      chatId,
      '⌨️ منوی اصلی در پایین صفحه فعال شد؛ برای استفاده یکی از دکمه‌ها را انتخاب کن.',
      PRIVATE_REPLY_KEYBOARD,
    );
  } catch (err) {
    // Keyboard delivery is an enhancement; it must not block the actual command.
    console.warn(`private reply keyboard delivery failed for chat ${chatId}: ${err.message}`);
  }
}

function subjectsListText(subjects) {
  if (!subjects.length) {
    return '📚 هنوز درسی ثبت نکرده‌ای. با دستور /addsubject ریاضیات اولین درست را اضافه کن.';
  }
  const lines = subjects.map((s, i) => `${toPersianDigits(i + 1)}. ${escapeHtml(s.name)}`);
  return `📚 درس‌های تو (${toPersianDigits(subjects.length)}):\n${lines.join('\n')}`;
}

function buildMenuRichHtml(isGroup) {
  const sections = [
    '<h1>🎓 پنل مدیریت مطالعه</h1>',
    '<p>برای اجرای هر عملیات، دکمهٔ مربوطه را انتخاب کن. هر دکمه، عملیات را برای شخصی اجرا می‌کند که روی آن می‌زند.</p>',
    '<h2>⏱ کنترل تایمر</h2>',
    '<tg-button-row align="center">' +
      '<tg-button type="callback_data" style="success" data="menu:start">▶ شروع مطالعه</tg-button>' +
      '<tg-button type="callback_data" style="danger" data="menu:end">⏹ پایان مطالعه</tg-button>' +
    '</tg-button-row>',
    '<h2>📊 گزارش‌های شخصی</h2>',
    '<tg-button-row align="center">' +
      '<tg-button type="callback_data" style="primary" data="menu:report:1">📋 امروز</tg-button>' +
      '<tg-button type="callback_data" style="primary" data="menu:report:7">📅 ۷ روز</tg-button>' +
      '<tg-button type="callback_data" style="primary" data="menu:report:30">📅 ۳۰ روز</tg-button>' +
    '</tg-button-row>',
  ];

  if (isGroup) {
    // Telegram currently has no dedicated gray Rich Message button style.
    // Use primary (blue), as requested, for group reports.
    sections.push(
      '<h2>👥 گزارش گروهی</h2>',
      '<tg-button-row align="center">' +
        '<tg-button type="callback_data" style="primary" data="menu:group:7">👥 گزارش گروهی ۷ روزه</tg-button>' +
        '<tg-button type="callback_data" style="primary" data="menu:group:30">👥 گزارش گروهی ۳۰ روزه</tg-button>' +
      '</tg-button-row>',
    );
  }

  sections.push(
    '<h2>📚 مدیریت درس‌ها</h2>',
    '<tg-button-row align="center">' +
      '<tg-button type="callback_data" style="primary" data="menu:subjects">📖 درس‌های من</tg-button>' +
      '<tg-button type="callback_data" style="primary" data="menu:help">❔ راهنما</tg-button>' +
    '</tg-button-row>',
    '<p>افزودن درس: <code>/addsubject نام درس</code></p>',
    '<p>حذف درس: <code>/delsubject نام درس</code></p>',
    '<p>هر نفر فقط یک تایمر فعال دارد؛ شروع تایمر جدید، تایمر قبلی را ذخیره می‌کند.</p>',
    '<p>نکته: فرمان /p تایمر را متوقف و مدت مطالعه را ذخیره می‌کند؛ مکث موقتِ جداگانه در این نسخه وجود ندارد.</p>',
  );

  if (!isGroup) {
    sections.push(
      '<h2>📝 آزمون‌ها</h2>',
      '<tg-button-row align="center">' +
        '<tg-button type="callback_data" style="primary" data="exam:main">📝 بخش آزمون‌ها</tg-button>' +
      '</tg-button-row>',
      '<h2>🎨 ظاهر گزارش‌ها</h2>',
      '<tg-button-row align="center">' +
        '<tg-button type="callback_data" style="primary" data="menu:theme">🎨 انتخاب پوسته</tg-button>' +
      '</tg-button-row>',
    );
  }

  return sections.join('');
}

function buildMenuFallbackKeyboard(isGroup) {
  const rows = [
    [
      { text: '▶ شروع مطالعه', callback_data: 'menu:start', style: 'success' },
      { text: '⏹ پایان مطالعه', callback_data: 'menu:end', style: 'danger' },
    ],
    [
      { text: '📋 گزارش امروز', callback_data: 'menu:report:1', style: 'primary' },
      { text: '📅 گزارش ۷ روزه', callback_data: 'menu:report:7', style: 'primary' },
      { text: '📅 گزارش ۳۰ روزه', callback_data: 'menu:report:30', style: 'primary' },
    ],
  ];
  if (isGroup) {
    rows.push([
      { text: '👥 گروهی ۷ روزه', callback_data: 'menu:group:7', style: 'primary' },
      { text: '👥 گروهی ۳۰ روزه', callback_data: 'menu:group:30', style: 'primary' },
    ]);
  }
  rows.push([
    { text: '📖 درس‌های من', callback_data: 'menu:subjects', style: 'primary' },
    { text: '❔ راهنما', callback_data: 'menu:help', style: 'primary' },
  ]);
  if (!isGroup) {
    rows.push([
      { text: '📝 بخش آزمون‌ها', callback_data: 'exam:main', style: 'primary' },
    ]);
    rows.push([
      { text: '🎨 انتخاب پوسته', callback_data: 'menu:theme', style: 'primary' },
    ]);
  }
  return { inline_keyboard: rows };
}

async function sendStudyMenu(env, chatId, isGroup) {
  const richHtml = buildMenuRichHtml(isGroup);
  try {
    await sendRichMessage(env, chatId, richHtml);
    return { richSent: true, fallbackSent: false };
  } catch (err) {
    console.error(`Rich menu delivery failed for chat ${chatId}: ${err.message}`);
    const fallbackText = [
      '🎓 <b>پنل مدیریت مطالعه</b>',
      '',
      'برای اجرای عملیات، یکی از دکمه‌ها را انتخاب کن.',
      'افزودن درس: <code>/addsubject نام درس</code>',
      'حذف درس: <code>/delsubject نام درس</code>',
      'نکته: /p تایمر را پایان می‌دهد و مدت را ذخیره می‌کند؛ مکث موقت جداگانه وجود ندارد.',
    ].join('\n');
    await sendMessage(env, chatId, fallbackText, buildMenuFallbackKeyboard(isGroup));
    return { richSent: false, fallbackSent: true };
  }
}

// Parse "/cmd@BotUsername rest of text". Works in private chats and groups.
export function parseCommand(text) {
  const m = /^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]{3,64}))?(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  return {
    command: m[1].toLowerCase(),
    botUsername: m[2] ? m[2].toLowerCase() : null,
    args: (m[3] || '').trim(),
  };
}

const READING_MEMBER_TAG = '(داره می‌خونه)';

function supportsMemberTags(member) {
  return member && (member.status === 'member' || member.status === 'restricted');
}

async function readMemberTag(env, chatId, userId) {
  try {
    const member = await getChatMember(env, chatId, userId);
    if (!supportsMemberTags(member)) return { available: false, tag: null };
    return { available: true, tag: typeof member.tag === 'string' ? member.tag : '' };
  } catch (err) {
    // Tag management is optional. A lookup failure must never block timer use.
    console.warn(`member tag lookup failed for user ${userId} in chat ${chatId}: ${err.message}`);
    return { available: false, tag: null };
  }
}

async function prepareReadingTag(env, chatId, userId, previousTimer) {
  if (!chatId || Number(chatId) >= 0) return { backup: null, shouldSet: false };

  const current = await readMemberTag(env, chatId, userId);
  if (!current.available) {
    return {
      backup: previousTimer?.member_tag_backup ?? null,
      shouldSet: false,
    };
  }

  if (current.tag === READING_MEMBER_TAG) {
    // A same-chat timer already owns this temporary tag. Carry its original
    // value forward instead of treating the temporary value as the nickname.
    const backup = previousTimer?.member_tag_backup ?? null;
    return { backup, shouldSet: backup !== null };
  }

  // The tag differs from our temporary value, so it is either the user's
  // original tag or a tag they changed manually while the timer was active.
  return { backup: current.tag, shouldSet: true };
}

async function applyReadingTag(env, chatId, userId, shouldSet) {
  if (!shouldSet || !chatId || Number(chatId) >= 0) return;
  try {
    await setChatMemberTag(env, chatId, userId, READING_MEMBER_TAG);
  } catch (err) {
    console.warn(`member tag update failed for user ${userId} in chat ${chatId}: ${err.message}`);
  }
}

async function restoreReadingTag(env, chatId, userId, originalTag) {
  if (!chatId || Number(chatId) >= 0 || originalTag === null || originalTag === undefined) return;

  try {
    const current = await readMemberTag(env, chatId, userId);
    // Restore only while our own temporary label is still present. If the
    // member or an admin changed the tag meanwhile, do not overwrite it.
    if (!current.available || current.tag !== READING_MEMBER_TAG) return;
    await setChatMemberTag(env, chatId, userId, originalTag);
  } catch (err) {
    console.warn(`member tag restore failed for user ${userId} in chat ${chatId}: ${err.message}`);
  }
}

function validIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

async function handleReportHtmlCallback(env, query, nowMs) {
  const data = typeof query.data === 'string' ? query.data : '';
  const chat = query.message?.chat;
  const clickerId = query.from?.id;
  if (!chat || !clickerId) {
    await answerCallbackQuery(env, query.id, 'این دکمه دیگر معتبر نیست.', true);
    return true;
  }

  const parts = data.split(':');
  let report;

  try {
    if (parts[0] !== 'html') {
      await answerCallbackQuery(env, query.id, 'درخواست نامعتبر است.', true);
      return true;
    }

    if (parts[1] === 'p' && parts.length === 5) {
      const days = validateReportDays(parts[2], null);
      const requesterId = Number(parts[3]);
      const endDate = parts[4];
      if (!days || !Number.isSafeInteger(requesterId) || requesterId !== clickerId || !validIsoDate(endDate)) {
        await answerCallbackQuery(env, query.id, 'این گزارش فقط برای درخواست‌کننده در دسترس است.', true);
        return true;
      }
      report = await buildPreviewReportForEndDate(env, requesterId, endDate, days, nowMs);
    } else if (parts[1] === 'g' && parts.length === 4) {
      const days = validateReportDays(parts[2], null);
      const endDate = parts[3];
      if (!days || !validIsoDate(endDate) || (chat.type !== 'group' && chat.type !== 'supergroup')) {
        await answerCallbackQuery(env, query.id, 'این گزارش گروهی معتبر نیست.', true);
        return true;
      }
      report = await buildGroupReportForEndDate(env, chat.id, endDate, days);
    } else if (parts[1] === 'd' && parts.length === 3) {
      if (!validIsoDate(parts[2]) || chat.type !== 'private' || Number(chat.id) !== clickerId) {
        await answerCallbackQuery(env, query.id, 'این گزارش روزانه معتبر نیست.', true);
        return true;
      }
      report = await buildDailyReportForDate(env, clickerId, parts[2]);
    } else {
      await answerCallbackQuery(env, query.id, 'درخواست نامعتبر است.', true);
      return true;
    }

    await answerCallbackQuery(env, query.id, 'در حال آماده‌سازی گزارش مصور…');

    // Theme is resolved for the person who requested the personal report or
    // pressed the group-report download button. Preferences never leak across users.
    const themePreferences = await dbApi.getUserThemePreferences(env.DB, clickerId);
    // Render the standalone HTML only after an explicit button press.
    const html = renderReportHtml(report, themePreferences);
    const message = query.message;
    const messageId = message.message_id;
    const originalRichMessage = message.rich_message;

    if (Number.isSafeInteger(messageId) && Array.isArray(originalRichMessage?.blocks)) {
      // Rich Message buttons are blocks inside rich_message, not reply_markup.
      // Keep every existing report block, remove the button row, then append
      // the HTML file as the final document block in the same message.
      const reportBlocks = originalRichMessage.blocks.filter((block) => block?.type !== 'buttons');
      const richMessage = {
        blocks: [
          ...reportBlocks,
          { type: 'divider' },
          { type: 'heading', text: '📊 گزارش تصویری مطالعه', size: 2 },
          { type: 'paragraph', text: 'نسخهٔ کامل گزارش در قالب فایل HTML' },
          {
            type: 'document',
            document: { type: 'document', media: 'attach://report' },
          },
        ],
        is_rtl: originalRichMessage.is_rtl ?? true,
      };

      try {
        await editRichMessageWithDocument(
          env,
          chat.id,
          messageId,
          richMessage,
          html,
          report.filename,
        );
      } catch (editErr) {
        // If Telegram rejects the embedded upload, still remove the button
        // and deliver the file as a reply immediately below the report.
        console.warn(`Rich message document edit failed for chat ${chat.id}: ${editErr.message}`);
        try {
          await editRichMessage(env, chat.id, messageId, {
            blocks: reportBlocks,
            is_rtl: originalRichMessage.is_rtl ?? true,
          });
        } catch (cleanupErr) {
          console.warn(`Rich message button cleanup failed for chat ${chat.id}: ${cleanupErr.message}`);
        }
        await sendDocument(
          env,
          chat.id,
          html,
          report.filename,
          report.caption,
          'text/html; charset=utf-8',
          messageId,
        );
      }
    } else if (Number.isSafeInteger(messageId)) {
      // Compatibility path for the compact sendMessage fallback, which uses
      // a regular inline keyboard instead of Rich Message button blocks.
      try {
        await editMessageReplyMarkup(env, chat.id, messageId);
      } catch (cleanupErr) {
        console.warn(`Inline keyboard cleanup failed for chat ${chat.id}: ${cleanupErr.message}`);
      }
      await sendDocument(
        env,
        chat.id,
        html,
        report.filename,
        report.caption,
        'text/html; charset=utf-8',
        messageId,
      );
    } else {
      // A callback without a usable message identifier is unusual; retain the
      // previous delivery behavior rather than dropping the requested report.
      await sendDocument(env, chat.id, html, report.filename, report.caption, 'text/html; charset=utf-8');
    }
  } catch (err) {
    console.error(`HTML report callback failed: ${err.message}`);
    try {
      await answerCallbackQuery(env, query.id, 'ارسال گزارش ناموفق بود. دوباره تلاش کن.', true);
    } catch {
      try {
        await sendMessage(env, chat.id, '⚠️ آماده‌سازی یا ارسال گزارش HTML با خطا مواجه شد.');
      } catch {
        // No further recovery is available.
      }
    }
  }
  return true;
}

async function handleMenuCallback(env, query, nowMs) {
  const chat = query.message?.chat;
  const clicker = query.from;
  const data = typeof query.data === 'string' ? query.data : '';
  if (!chat || !Number.isSafeInteger(clicker?.id) || !data.startsWith('menu:')) {
    await answerCallbackQuery(env, query.id, 'این دکمه دیگر معتبر نیست.', true);
    return true;
  }

  const isGroup = chat.type === 'group' || chat.type === 'supergroup';
  const parts = data.split(':');
  let parsed;

  if (data === 'menu:start') {
    parsed = { command: 's', args: '' };
  } else if (data === 'menu:end') {
    parsed = { command: 'p', args: '' };
  } else if (data === 'menu:subjects') {
    parsed = { command: 'subjects', args: '' };
  } else if (data === 'menu:help') {
    parsed = { command: 'help', args: '' };
  } else if (data === 'menu:theme' && !isGroup) {
    parsed = { command: 'theme', args: '' };
  } else if (data === 'menu:addsubject') {
    parsed = { command: 'addsubject', args: '' };
  } else if (data === 'menu:delsubject') {
    parsed = { command: 'delsubject', args: '' };
  } else if (parts.length === 3 && parts[1] === 'report' && ['1', '7', '30'].includes(parts[2])) {
    parsed = { command: 'report', args: parts[2] === '1' ? '' : parts[2] };
  } else if (parts.length === 3 && parts[1] === 'group' && ['7', '30'].includes(parts[2])) {
    if (!isGroup) {
      await answerCallbackQuery(env, query.id, 'گزارش گروهی فقط داخل گروه قابل استفاده است.', true);
      return true;
    }
    parsed = { command: 'report_all', args: parts[2] };
  } else {
    await answerCallbackQuery(env, query.id, 'عملیات نامعتبر است.', true);
    return true;
  }

  try {
    // Each shared-menu action runs as the person who pressed the button.
    // This keeps timers and personal reports isolated between group members.
    const { existed } = await dbApi.ensureUser(
      env.DB,
      clicker.id,
      clicker.first_name || 'دوست من',
      !isGroup,
      nowMs,
    );

    try {
      if (parsed.command === 'report' || parsed.command === 'report_all') {
        await answerCallbackQuery(env, query.id, 'در حال آماده‌سازی گزارش…');
      } else {
        await answerCallbackQuery(env, query.id);
      }
    } catch (ackErr) {
      // A callback acknowledgment failure must not suppress the requested action.
      console.warn(`menu callback acknowledgment failed: ${ackErr.message}`);
    }

    const reply = await routeCommand(env, {
      from: clicker,
      chat,
      parsed,
      isGroup,
      nowMs,
      userExisted: existed,
    });
    if (reply) await sendMessage(env, chat.id, reply);
  } catch (err) {
    console.error(`menu callback failed for user ${clicker.id}: ${err.message}`);
    try {
      await sendMessage(env, chat.id, '⚠️ اجرای این عملیات با خطا مواجه شد. دوباره تلاش کن.');
    } catch {
      // Nothing else can be done if Telegram cannot accept the error message.
    }
  }

  return true;
}

async function routeCommand(env, ctx) {
  const db = env.DB;
  const timeZone = env.DEFAULT_TIME_ZONE || 'Asia/Tehran';
  const { from, chat, parsed, isGroup, nowMs, userExisted } = ctx;
  const cmd = parsed.command;

  switch (cmd) {
    case 'start': {
      if (isGroup) return SHORT_GROUP_HELP;
      await showPrivateReplyKeyboard(env, chat.id);
      const hello = userExisted ? 'خوش برگشتی' : 'سلام';
      await sendRichMessage(env, chat.id, buildHelpRichHtml(`${hello} ${escapeHtml(from.first_name || '')}! 👋`));
      return null;
    }

    case 'help':
      if (isGroup) return SHORT_GROUP_HELP;
      if (!parsed.fromReplyKeyboard) await showPrivateReplyKeyboard(env, chat.id);
      await sendRichMessage(env, chat.id, buildHelpRichHtml());
      return null;

    case 'menu':
      if (!isGroup && !parsed.fromReplyKeyboard) await showPrivateReplyKeyboard(env, chat.id);
      await sendStudyMenu(env, chat.id, isGroup);
      return null;

    case 'exams':
      if (isGroup) return '⚠️ بخش آزمون‌ها فقط در گفت‌وگوی خصوصی قابل استفاده است.';
      await showExamMenu(env, chat.id, from.id, nowMs);
      return null;

    case 'theme':
      if (isGroup) return '⚠️ تنظیم پوستهٔ شخصی فقط در گفت‌وگوی خصوصی قابل استفاده است.';
      if (parsed.args) return 'ℹ️ دستور /theme نیازی به ورودی ندارد.';
      await sendThemeSettings(env, chat.id, from.id, nowMs);
      return null;

    case 'addsubject': {
      const name = parsed.args;
      if (!name) return '✍️ نام درس را بنویس. مثال:\n/addsubject ریاضیات';
      if (name.length > MAX_SUBJECT_LENGTH) {
        return `⚠️ نام درس حداکثر ${toPersianDigits(MAX_SUBJECT_LENGTH)} کاراکتر است.`;
      }
      const norm = normalizeSubjectName(name);
      if (!norm) return '⚠️ این نام معتبر نیست.';
      if (norm === NO_SUBJECT_NORM) {
        return `⚠️ نام «${NO_SUBJECT_LABEL}» مخصوص مطالعهٔ بدون درس است؛ نام دیگری انتخاب کن.`;
      }
      const count = await dbApi.countSubjects(db, from.id);
      if (count >= MAX_SUBJECTS) {
        return `⚠️ حداکثر ${toPersianDigits(MAX_SUBJECTS)} درس می‌توانی ثبت کنی.`;
      }
      if (await dbApi.findSubject(db, from.id, norm)) {
        return `⚠️ درس «${escapeHtml(name)}» قبلاً ثبت شده است.`;
      }
      await dbApi.insertSubject(db, from.id, name, norm, nowMs);
      return `✅ درس «${escapeHtml(name)}» ثبت شد.`;
    }

    case 'subjects': {
      const subjects = await dbApi.listSubjects(db, from.id);
      return subjectsListText(subjects);
    }

    case 'delsubject': {
      const name = parsed.args;
      if (!name) return '✍️ نام درس را بنویس. مثال:\n/delsubject ریاضیات';
      const norm = normalizeSubjectName(name);
      const subject = await dbApi.findSubject(db, from.id, norm);
      if (!subject) {
        const subjects = await dbApi.listSubjects(db, from.id);
        return `❌ درسی با نام «${escapeHtml(name)}» پیدا نشد.\n\n${subjectsListText(subjects)}`;
      }
      await dbApi.deleteSubject(db, from.id, subject.id);
      return `🗑 درس «${escapeHtml(subject.name)}» حذف شد.\n(مدت‌های ثبت‌شدهٔ قبلی محفوظ می‌مانند.)`;
    }

    case 's': {
      let subject = null;
      if (parsed.args) {
        const norm = normalizeSubjectName(parsed.args);
        subject = await dbApi.findSubject(db, from.id, norm);
        if (!subject) {
          const subjects = await dbApi.listSubjects(db, from.id);
          return (
            `❌ درسی با نام «${escapeHtml(parsed.args)}» ثبت نشده است.\n\n` +
            `${subjectsListText(subjects)}\n\n` +
            `اول با /addsubject ${parsed.args} آن را ثبت کن.`
          );
        }
      }
      const previousTimer = await dbApi.getActiveTimer(db, from.id);
      const sameTimerChat = previousTimer && String(previousTimer.chat_id) === String(chat.id);
      const readingTagState = isGroup
        ? await prepareReadingTag(env, chat.id, from.id, sameTimerChat ? previousTimer : null)
        : { backup: null, shouldSet: false };

      if (previousTimer && Number(previousTimer.chat_id) < 0 && !sameTimerChat) {
        await restoreReadingTag(env, previousTimer.chat_id, from.id, previousTimer.member_tag_backup);
      }

      const result = await startStudyTimer(
        db,
        from.id,
        chat.id,
        subject,
        nowMs,
        timeZone,
        isGroup ? readingTagState.backup : null,
      );
      if (isGroup) await applyReadingTag(env, chat.id, from.id, readingTagState.shouldSet);
      const lines = [];
      if (result.stoppedPrevious) {
        lines.push(
          `⏹ تایمر قبلی «${escapeHtml(result.stoppedPrevious.name)}» پس از ` +
            `${formatDurationPersian(result.stoppedPrevious.durationS)} ذخیره شد.`,
        );
      }
      lines.push(
        `⏱ تایمر <b>${escapeHtml(subject ? subject.name : NO_SUBJECT_LABEL)}</b> شروع شد — ` +
          `ساعت ${toPersianDigits(localTimeStr(nowMs, timeZone))}`,
      );
      lines.push('برای پایان، /p را بفرست.');
      return lines.join('\n');
    }

    case 'who': {
      if (!isGroup) return '⚠️ دستور /who فقط داخل گروه قابل استفاده است.';
      if (parsed.args) return 'ℹ️ دستور /who نیازی به ورودی ندارد.';

      const activeTimers = await dbApi.listActiveTimersForChat(db, chat.id);
      if (!activeTimers.length) {
        return '👥 در حال حاضر کسی در این گروه مشغول مطالعه نیست.';
      }

      const lines = activeTimers.map((timer, index) => {
        const elapsedSeconds = Math.max(0, Math.floor((nowMs - Number(timer.session_started_at ?? timer.started_at)) / 1000));
        return (
          `<b>${toPersianDigits(index + 1)}. ${escapeHtml(timer.first_name || 'عضو')}</b> — ` +
          `${escapeHtml(timer.subject_name)}\n` +
          `⏱ مدت نوبت فعلی: <b>${formatDurationPersian(elapsedSeconds)}</b>`
        );
      });

      return `👥 <b>در حال مطالعه در این گروه (${toPersianDigits(activeTimers.length)} نفر)</b>\n\n${lines.join('\n\n')}`;
    }

    case 'p': {
      const stopped = await stopStudyTimer(db, from.id, nowMs, timeZone);
      if (!stopped) return '⏹ فعلاً تایمر فعالی نداری. با /s شروع کن!';
      await restoreReadingTag(env, stopped.timer.chat_id, from.id, stopped.timer.member_tag_backup);
      return (
        `✅ مطالعهٔ «${escapeHtml(stopped.timer.subject_name)}» تمام شد.\n` +
        `⏱ مدت: <b>${formatDurationPersian(stopped.durationS)}</b>\nآفرین! 💪`
      );
    }

    case 'my_flowers': {
      if (isGroup) return null;
      if (parsed.args) return 'این دستور ورودی نمی‌گیرد.';

      const [sessionDays, activeTimer] = await Promise.all([
        dbApi.listGardenStudyDays(db, from.id),
        dbApi.getActiveTimer(db, from.id),
      ]);
      const garden = calculateGarden({ sessionDays, activeTimer, nowMs, timeZone });
      const html = renderGardenHtml(garden, nowMs, timeZone);
      await sendDocument(
        env,
        chat.id,
        html,
        'my-garden.html',
        buildGardenCaption(garden),
        'text/html; charset=utf-8',
      );
      return null;
    }

    case 'report': {
      const days = validateReportDays(parsed.args, 1);
      if (days === null) return '⚠️ تعداد روز معتبر نیست. عددی بین ۱ تا ۹۰ وارد کن. مثال: /report 7';
      const report = await buildPreviewReport(env, from.id, nowMs, days);
      await sendReportToChat(env, chat.id, report, `html:p:${days}:${from.id}:${report.endDate}`);
      return null;
    }

    case 'report_all': {
      if (!isGroup) return '⚠️ دستور /report_all فقط داخل گروه قابل استفاده است.';
      const days = validateReportDays(parsed.args, 7);
      if (days === null) return '⚠️ تعداد روز معتبر نیست. عددی بین ۱ تا ۹۰ وارد کن. مثال: /report_all 7';
      const report = await buildGroupReport(env, chat.id, nowMs, days);
      await sendReportToChat(env, chat.id, report, `html:g:${days}:${report.endDate}`);
      return null;
    }

    default:
      // In groups stay silent on unknown commands to avoid spam.
      return isGroup ? null : '🤔 این دستور را نمی‌شناسم. /help را ببین.';
  }
}

// Entry point for one Telegram update. Returns true when the update was
// handled (even if it was a duplicate we skipped).
export async function handleUpdate(env, update, nowMs = Date.now()) {
  if (!update) return false;

  if (update.callback_query) {
    const fresh = await dbApi.markUpdateProcessed(env.DB, update.update_id, nowMs);
    if (!fresh) return true;
    const callbackData = typeof update.callback_query.data === 'string' ? update.callback_query.data : '';
    if (callbackData.startsWith('exam:')) {
      return handleExamCallback(env, update.callback_query, nowMs);
    }
    if (callbackData.startsWith('html:')) {
      return handleReportHtmlCallback(env, update.callback_query, nowMs);
    }
    if (callbackData.startsWith('theme:')) {
      return handleThemeCallback(env, update.callback_query, nowMs);
    }
    if (callbackData.startsWith('menu:')) {
      return handleMenuCallback(env, update.callback_query, nowMs);
    }
    await answerCallbackQuery(env, update.callback_query.id, 'این دکمه دیگر معتبر نیست.', true);
    return true;
  }

  const msg = update.message;
  if (!msg || !msg.from || typeof msg.text !== 'string' || !msg.chat) return false;
  if (msg.chat.type === 'channel') return false;

  const isGroup = msg.chat.type === 'group' || msg.chat.type === 'supergroup';
  const keyboardAction = !isGroup ? PRIVATE_KEYBOARD_ACTIONS.get(msg.text.trim()) : null;
  const parsed = parseCommand(msg.text) || (keyboardAction ? { ...keyboardAction, fromReplyKeyboard: true } : null);

  if (!parsed && isGroup) return false;

  const fresh = await dbApi.markUpdateProcessed(env.DB, update.update_id, nowMs);
  if (!fresh) return true;

  try {
    if (!isGroup) {
      const examTextHandled = await handleExamText(env, msg, nowMs);
      if (examTextHandled) return true;
    }
    if (!parsed) {
      await sendMessage(env, msg.chat.id, 'برای دیدن دستورها /help را بفرست. 📚');
      return true;
    }

    const { existed } = await dbApi.ensureUser(env.DB, msg.from.id, msg.from.first_name || 'دوست من', !isGroup, nowMs);
    const reply = await routeCommand(env, {
      from: msg.from,
      chat: msg.chat,
      parsed,
      isGroup,
      nowMs,
      userExisted: existed,
    });
    if (reply) await sendMessage(env, msg.chat.id, reply);
  } catch (err) {
    console.error(`command handling failed: ${err.message}`);
    try {
      await sendMessage(env, msg.chat.id, '⚠️ خطایی رخ داد. لطفاً دوباره تلاش کن.');
    } catch {
      // If even the error message cannot be delivered, nothing more to do.
    }
  }
  return true;
}
