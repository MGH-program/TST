// Private-chat exam management UI and workflow state.
// All navigation stays inside one Telegram Rich Message and edits that message
// instead of generating a new bot message for every inline action.

import * as dbApi from './database.js';
import { normalizeSubjectName, escapeHtml, toPersianDigits } from './util.js';
import { sendRichMessage, editRichMessage, answerCallbackQuery, sendDocument } from './telegram.js';
import { buildExamReportHtml } from './exam-report-html.js';

const INTERACTION_TTL_MS = 30 * 60 * 1000;
const DATE_PAGE_SIZE = 10;
const SUBJECT_PAGE_SIZE = 10;
const REPORT_DATE_PAGE_SIZE = 10;
const PERCENTAGE_TABLE_SUBJECTS = 6;

function persianInput(value) {
  return String(value)
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .trim();
}

export function parseExamDate(raw) {
  const value = persianInput(raw).replace(/-/g, '/');
  const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (year >= 1300 && year <= 1500) {
    return `${year.toString().padStart(4, '0')}/${month.toString().padStart(2, '0')}/${day.toString().padStart(2, '0')}`;
  }
  if (year >= 1900 && year <= 2100) {
    const date = new Date(Date.UTC(year, month - 1, day, 12));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
    return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
  }
  return null;
}

export function parseExamScore(raw) {
  const value = persianInput(raw).replace(/٬/g, '').replace(/،/g, '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parseExamPercentage(raw) {
  const value = parseExamScore(raw);
  return value !== null && value >= 0 && value <= 100 ? value : null;
}

function scoreText(value) {
  return toPersianDigits(String(Number(value)));
}

function button(label, callbackData, style = 'primary') {
  return `<tg-button type="callback_data" style="${style}" data="${escapeHtml(callbackData)}">${escapeHtml(label)}</tg-button>`;
}

function buttonRows(items, perRow = 2) {
  const rows = [];
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(`<tg-button-row align="center">${items.slice(i, i + perRow).join('')}</tg-button-row>`);
  }
  return rows.join('');
}

function makeScreen(title, body = '', buttons = []) {
  const buttonHtml = buttons.length ? buttonRows(buttons) : '';
  return `<h1>${title}</h1>${body}${buttonHtml}`;
}

async function renderScreen(env, chatId, messageId, html) {
  if (Number.isSafeInteger(messageId) && messageId > 0) {
    try {
      return await editRichMessage(env, chatId, messageId, { html, is_rtl: true });
    } catch (err) {
      // Telegram returns this when a user presses the same action repeatedly.
      if (/message is not modified/i.test(err.message)) return null;
      throw err;
    }
  }
  return sendRichMessage(env, chatId, html);
}

async function getFreshInteraction(env, userId, chatId, nowMs) {
  const found = await dbApi.getExamInteraction(env.DB, userId, chatId);
  if (!found) return null;
  if (nowMs - Number(found.updatedAt) > INTERACTION_TTL_MS) {
    await dbApi.clearExamInteraction(env.DB, userId, chatId);
    return null;
  }
  return found.state;
}

async function setState(env, userId, chatId, state, nowMs) {
  await dbApi.setExamInteraction(env.DB, userId, chatId, state, nowMs);
}

function cancelButton() {
  return button('لغو', 'exam:cancel', 'danger');
}

function backButton(callbackData = 'exam:main') {
  return button('بازگشت', callbackData, 'link');
}

function inputPrompt(title, prompt, error = '') {
  const errorHtml = error ? `<p><b>⚠️ ${escapeHtml(error)}</b></p>` : '';
  return makeScreen(title, `${errorHtml}<p>${prompt}</p><p>پس از ارسال پاسخ، همین صفحه به‌روزرسانی می‌شود.</p>`, [cancelButton()]);
}

export async function showExamMenu(env, chatId, userId, nowMs, messageId = undefined, notice = '') {
  await dbApi.ensureUser(env.DB, userId, 'کاربر', true, nowMs);
  const series = await dbApi.listExamSeries(env.DB, userId);
  const body = [
    notice ? `<p><b>${escapeHtml(notice)}</b></p>` : '',
    '<p>یکی از سری‌های آزمون را انتخاب کن یا یک سری جدید بساز.</p>',
    series.length
      ? buttonRows(series.map((item) => button(item.name, `exam:series:${item.id}`), 1))
      : '<p>هنوز سری آزمونی ایجاد نکرده‌ای.</p>',
  ].join('');
  const html = makeScreen('📝 بخش آزمون‌ها', body, [
    button('➕ افزودن سری آزمون جدید', 'exam:addseries', 'success'),
    button('بازگشت به منوی اصلی', 'exam:close', 'link'),
  ]);
  return renderScreen(env, chatId, messageId, html);
}

async function showSeriesMenu(env, chatId, userId, seriesId, messageId, notice = '') {
  const series = await dbApi.findExamSeries(env.DB, userId, seriesId);
  if (!series) {
    await showExamMenu(env, chatId, userId, Date.now(), messageId, 'این سری آزمون پیدا نشد.');
    return false;
  }
  const body = [
    notice ? `<p><b>✅ ${escapeHtml(notice)}</b></p>` : '',
    `<p>سری انتخاب‌شده: <b>${escapeHtml(series.name)}</b></p>`,
    '<p>از این بخش می‌توانی نتایج را ثبت کنی یا گزارش‌های این سری را ببینی.</p>',
  ].join('');
  await renderScreen(env, chatId, messageId, makeScreen('📚 مدیریت سری آزمون', body, [
    button('📊 گزارش آزمون‌ها', `exam:reports:${seriesId}`),
    button('➕ افزودن اطلاعات آزمون', `exam:add:${seriesId}`, 'success'),
    backButton('exam:main'),
  ]));
  return true;
}

async function showReportTypeMenu(env, chatId, seriesId, messageId) {
  await renderScreen(env, chatId, messageId, makeScreen('📊 گزارش آزمون‌ها',
    '<p>نوع گزارشی را که می‌خواهی مشاهده کنی انتخاب کن.</p>', [
      button('📈 گزارش ترازها', `exam:scorereport:${seriesId}`),
      button('٪ گزارش درصدها', `exam:pctreport:${seriesId}`),
      button('📄 دریافت فایل گزارش HTML', `exam:visual:${seriesId}`),
      backButton(`exam:series:${seriesId}`),
    ]));
}

async function showAddInfoMenu(env, chatId, seriesId, messageId) {
  await renderScreen(env, chatId, messageId, makeScreen('➕ افزودن اطلاعات آزمون',
    '<p>نوع اطلاعاتی را که می‌خواهی ثبت کنی انتخاب کن.</p>', [
      button('🗓 ثبت آزمون جدید', `exam:newdate:${seriesId}:exam`, 'success'),
      button('📈 ثبت تراز کل', `exam:showdatemode:${seriesId}:total`),
      button('📚 ثبت تراز درس', `exam:showdatemode:${seriesId}:subject`),
      button('٪ ثبت درصد درس', `exam:showdatemode:${seriesId}:percentage`),
      backButton(`exam:series:${seriesId}`),
    ]));
}

function richTable(headers, rows) {
  const head = `<tr>${headers.map((value) => `<th>${escapeHtml(value)}</th>`).join('')}</tr>`;
  const body = rows.length
    ? rows.map((row) => `<tr>${row.map((value) => `<td>${escapeHtml(value)}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${headers.length}">موردی برای نمایش وجود ندارد.</td></tr>`;
  return `<table bordered compact>${head}${body}</table>`;
}

async function showScoreReport(env, chatId, userId, seriesId, messageId, page = 0) {
  const data = await dbApi.listExamScoreReport(env.DB, userId, seriesId);
  const allDates = data.totals;
  const pageCount = Math.max(1, Math.ceil(allDates.length / REPORT_DATE_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const pageRows = allDates.slice(safePage * REPORT_DATE_PAGE_SIZE, (safePage + 1) * REPORT_DATE_PAGE_SIZE);
  const dateLabel = (value) => toPersianDigits(value);

  const sections = ['<p>ترازها به تفکیک تاریخ نمایش داده شده‌اند. مقادیر ثبت‌نشده با خط تیره مشخص می‌شوند.</p>'];
  if (!allDates.length) {
    sections.push('<p>هنوز آزمونی در این سری ثبت نشده است.</p>');
  } else {
    sections.push('<h2>تراز کل</h2>');
    sections.push(richTable(['تاریخ آزمون', 'تراز کل'], pageRows.map((row) => [
      dateLabel(row.exam_date), row.total_score === null ? '—' : scoreText(row.total_score),
    ])));

    const subjectMap = new Map();
    for (const row of data.subjects) {
      if (!subjectMap.has(row.subject_id)) {
        subjectMap.set(row.subject_id, { name: row.subject_name, values: new Map() });
      }
      subjectMap.get(row.subject_id).values.set(row.exam_date, row.score);
    }
    for (const subject of subjectMap.values()) {
      sections.push(`<h2>${escapeHtml(subject.name)}</h2>`);
      sections.push(richTable(['تاریخ آزمون', 'تراز'], pageRows.map((row) => [
        dateLabel(row.exam_date), subject.values.has(row.exam_date) ? scoreText(subject.values.get(row.exam_date)) : '—',
      ])));
    }
  }

  const nav = [];
  if (safePage > 0) nav.push(button('صفحهٔ قبل', `exam:scorereport:${seriesId}:${safePage - 1}`));
  if (safePage + 1 < pageCount) nav.push(button('صفحهٔ بعد', `exam:scorereport:${seriesId}:${safePage + 1}`));
  const pageInfo = allDates.length
    ? `<p>صفحه ${toPersianDigits(safePage + 1)} از ${toPersianDigits(pageCount)} · ${toPersianDigits(allDates.length)} آزمون</p>`
    : '';
  await renderScreen(env, chatId, messageId, makeScreen('📈 گزارش ترازها', `${pageInfo}${sections.join('')}`, [
    ...nav,
    backButton(`exam:reports:${seriesId}`),
  ]));
}

async function showPercentageReport(env, chatId, userId, seriesId, messageId, page = 0) {
  const rows = await dbApi.listExamPercentageReport(env.DB, userId, seriesId);
  const exams = await dbApi.listExams(env.DB, userId, seriesId);
  const dates = exams.map((item) => item.exam_date);
  const subjectMap = new Map();
  const valueMap = new Map();
  for (const row of rows) {
    if (row.subject_id === null) continue;
    subjectMap.set(row.subject_id, row.subject_name);
    valueMap.set(`${row.exam_date}:${row.subject_id}`, row.percentage);
  }
  const subjects = [...subjectMap.entries()];
  const datePageCount = Math.max(1, Math.ceil(dates.length / REPORT_DATE_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), datePageCount - 1);
  const pageDates = dates.slice(safePage * REPORT_DATE_PAGE_SIZE, (safePage + 1) * REPORT_DATE_PAGE_SIZE);
  const sections = ['<p>درصد هر درس در تاریخ‌های مختلف نمایش داده شده است؛ داده‌های ثبت‌نشده با خط تیره مشخص می‌شوند.</p>'];

  if (!dates.length || !subjects.length) {
    sections.push('<p>هنوز اطلاعات درصدی برای این سری ثبت نشده است.</p>');
  } else {
    for (let offset = 0; offset < subjects.length; offset += PERCENTAGE_TABLE_SUBJECTS) {
      const group = subjects.slice(offset, offset + PERCENTAGE_TABLE_SUBJECTS);
      sections.push(richTable(['تاریخ آزمون', ...group.map(([, name]) => name)], pageDates.map((date) => [
        toPersianDigits(date),
        ...group.map(([subjectId]) => {
          const value = valueMap.get(`${date}:${subjectId}`);
          return value === null || value === undefined ? '—' : `${scoreText(value)}٪`;
        }),
      ])));
    }
  }

  const nav = [];
  if (safePage > 0) nav.push(button('صفحهٔ قبل', `exam:pctreport:${seriesId}:${safePage - 1}`));
  if (safePage + 1 < datePageCount) nav.push(button('صفحهٔ بعد', `exam:pctreport:${seriesId}:${safePage + 1}`));
  const pageInfo = dates.length
    ? `<p>صفحه ${toPersianDigits(safePage + 1)} از ${toPersianDigits(datePageCount)} · ${toPersianDigits(dates.length)} آزمون</p>`
    : '';
  await renderScreen(env, chatId, messageId, makeScreen('٪ گزارش درصدها', `${pageInfo}${sections.join('')}`, [
    ...nav,
    backButton(`exam:reports:${seriesId}`),
  ]));
}

async function showDateMenu(env, chatId, userId, seriesId, mode, messageId, page = 0) {
  const exams = await dbApi.listExams(env.DB, userId, seriesId);
  const pageCount = Math.max(1, Math.ceil(exams.length / DATE_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const visible = exams.slice(safePage * DATE_PAGE_SIZE, (safePage + 1) * DATE_PAGE_SIZE);
  const items = visible.map((exam) => button(`📅 ${toPersianDigits(exam.exam_date)}`, `exam:date:${seriesId}:${exam.id}:${mode}`));
  items.push(button('➕ افزودن تاریخ آزمون جدید', `exam:newdate:${seriesId}:${mode}`, 'success'));
  if (safePage > 0) items.push(button('تاریخ‌های قبلی', `exam:dates:${seriesId}:${mode}:${safePage - 1}`));
  if (safePage + 1 < pageCount) items.push(button('تاریخ‌های بعدی', `exam:dates:${seriesId}:${mode}:${safePage + 1}`));
  items.push(backButton(`exam:add:${seriesId}`));
  const body = exams.length
    ? `<p>تاریخ آزمون موردنظر را انتخاب کن. ${toPersianDigits(exams.length)} آزمون ثبت شده است.</p>`
    : '<p>هنوز تاریخی ثبت نشده است؛ یک تاریخ جدید اضافه کن.</p>';
  await renderScreen(env, chatId, messageId, makeScreen('📅 انتخاب تاریخ آزمون', body, items));
}

async function showSubjectMenu(env, chatId, userId, seriesId, examId, mode, messageId, page = 0) {
  const subjects = await dbApi.listExamSubjects(env.DB, userId, seriesId);
  const pageCount = Math.max(1, Math.ceil(subjects.length / SUBJECT_PAGE_SIZE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const visible = subjects.slice(safePage * SUBJECT_PAGE_SIZE, (safePage + 1) * SUBJECT_PAGE_SIZE);
  const items = visible.map((subject) => button(
    subject.name,
    `exam:subject:${seriesId}:${examId}:${subject.id}:${mode}`,
  ));
  items.push(button('➕ افزودن درس جدید', `exam:newsubject:${seriesId}:${examId}:${mode}`, 'success'));
  if (safePage > 0) items.push(button('درس‌های قبلی', `exam:subjects:${seriesId}:${examId}:${mode}:${safePage - 1}`));
  if (safePage + 1 < pageCount) items.push(button('درس‌های بعدی', `exam:subjects:${seriesId}:${examId}:${mode}:${safePage + 1}`));
  items.push(backButton(`exam:add:${seriesId}`));
  const body = subjects.length
    ? '<p>درس موردنظر را انتخاب کن.</p>'
    : '<p>هنوز درسی برای این سری ثبت نشده است؛ می‌توانی درس جدید بسازی.</p>';
  await renderScreen(env, chatId, messageId, makeScreen('📚 انتخاب درس', body, items));
}

async function showValuePrompt(env, chatId, userId, state, nowMs, error = '') {
  await setState(env, userId, chatId, state, nowMs);
  const kindLabel = state.kind === 'total' ? 'تراز کل' : state.kind === 'percentage' ? 'درصد درس' : 'تراز درس';
  const subjectPart = state.subjectName ? `درس: <b>${escapeHtml(state.subjectName)}</b><br/>` : '';
  const prompt = state.kind === 'percentage'
    ? 'درصد را به‌صورت عددی بین ۰ تا ۱۰۰ بفرست.'
    : 'مقدار تراز را به‌صورت عددی بفرست.';
  await renderScreen(env, chatId, state.messageId, inputPrompt(`✍️ ثبت ${kindLabel}`, `${subjectPart}${prompt}`, error));
}

async function showValueReview(env, chatId, userId, state, nowMs) {
  await setState(env, userId, chatId, state, nowMs);
  const kindLabel = state.kind === 'total' ? 'تراز کل' : state.kind === 'percentage' ? 'درصد درس' : 'تراز درس';
  const subjectPart = state.subjectName ? `<p>درس: <b>${escapeHtml(state.subjectName)}</b></p>` : '';
  const existingLine = state.existingValue !== undefined
    ? `<p><b>⚠️ مقدار قبلی ${scoreText(state.existingValue)}${state.kind === 'percentage' ? '٪' : ''} جایگزین خواهد شد.</b></p>`
    : '';
  const html = makeScreen('🔎 بررسی اطلاعات', [
    `<p>نوع داده: <b>${kindLabel}</b></p>`,
    subjectPart,
    `<p>تاریخ آزمون: <b>${escapeHtml(toPersianDigits(state.examDate))}</b></p>`,
    `<p>مقدار جدید: <b>${scoreText(state.value)}${state.kind === 'percentage' ? '٪' : ''}</b></p>`,
    existingLine,
    '<p>برای ذخیره، اطلاعات را تأیید کن.</p>',
  ].join(''), [
    button('✅ تأیید و ذخیره', 'exam:save', 'success'),
    cancelButton(),
  ]);
  await renderScreen(env, chatId, state.messageId, html);
}

async function setValueInputState(env, chatId, userId, messageId, seriesId, exam, kind, nowMs) {
  await showValuePrompt(env, chatId, userId, {
    step: 'enter_value', seriesId, examId: exam.id, examDate: exam.exam_date, kind, messageId,
  }, nowMs);
}

export async function handleExamText(env, msg, nowMs) {
  if (msg.chat.type !== 'private') return false;
  const state = await getFreshInteraction(env, msg.from.id, msg.chat.id, nowMs);
  if (!state) return false;
  const text = persianInput(msg.text);
  const messageId = state.messageId;

  if (state.step === 'add_series_name') {
    const name = text.trim();
    if (!name) {
      await renderScreen(env, msg.chat.id, messageId, inputPrompt('➕ سری آزمون جدید', 'نام سری آزمون را بفرست.', 'نام سری نمی‌تواند خالی باشد.'));
      return true;
    }
    if (name.length > 64) {
      await renderScreen(env, msg.chat.id, messageId, inputPrompt('➕ سری آزمون جدید', 'نام سری آزمون را بفرست.', 'نام سری حداکثر ۶۴ نویسه است.'));
      return true;
    }
    const norm = normalizeSubjectName(name);
    if (!norm) {
      await renderScreen(env, msg.chat.id, messageId, inputPrompt('➕ سری آزمون جدید', 'نام سری آزمون را بفرست.', 'نام سری معتبر نیست.'));
      return true;
    }
    if (await dbApi.findExamSeriesByName(env.DB, msg.from.id, norm)) {
      await renderScreen(env, msg.chat.id, messageId, inputPrompt('➕ سری آزمون جدید', 'نام دیگری برای سری آزمون بفرست.', 'سری‌ای با این نام قبلاً وجود دارد.'));
      return true;
    }
    const seriesId = await dbApi.insertExamSeries(env.DB, msg.from.id, name, norm, nowMs);
    await dbApi.clearExamInteraction(env.DB, msg.from.id, msg.chat.id);
    await showSeriesMenu(env, msg.chat.id, msg.from.id, seriesId, messageId, `سری «${name}» ساخته شد.`);
    return true;
  }

  if (state.step === 'add_exam_date') {
    const date = parseExamDate(text);
    if (!date) {
      await renderScreen(env, msg.chat.id, messageId,
        inputPrompt('📅 تاریخ آزمون', 'تاریخ را با قالب ۱۴۰۵/۰۹/۰۱ وارد کن.', 'تاریخ نامعتبر است.'));
      return true;
    }
    let exam = await dbApi.findExamByDate(env.DB, msg.from.id, state.seriesId, date);
    const existed = Boolean(exam);
    if (!exam) exam = { id: await dbApi.insertExam(env.DB, msg.from.id, state.seriesId, date, nowMs), exam_date: date };
    if (state.mode === 'exam') {
      await dbApi.clearExamInteraction(env.DB, msg.from.id, msg.chat.id);
      const notice = existed ? `آزمون ${date} از قبل ثبت شده بود.` : `آزمون ${date} ثبت شد.`;
      await showSeriesMenu(env, msg.chat.id, msg.from.id, state.seriesId, messageId, notice);
      return true;
    }
    if (state.mode === 'total') {
      await setValueInputState(env, msg.chat.id, msg.from.id, messageId, state.seriesId, exam, 'total', nowMs);
    } else if (state.mode === 'subject' || state.mode === 'percentage') {
      await showSubjectMenu(env, msg.chat.id, msg.from.id, state.seriesId, exam.id, state.mode, messageId);
    } else {
      await dbApi.clearExamInteraction(env.DB, msg.from.id, msg.chat.id);
      await showSeriesMenu(env, msg.chat.id, msg.from.id, state.seriesId, messageId, 'عملیات نامعتبر بود.');
    }
    return true;
  }

  if (state.step === 'add_subject_name') {
    const name = text.trim();
    if (!name || name.length > 64) {
      const issue = !name ? 'نام درس نمی‌تواند خالی باشد.' : 'نام درس حداکثر ۶۴ نویسه است.';
      await renderScreen(env, msg.chat.id, messageId, inputPrompt('➕ افزودن درس', 'نام درس را بفرست.', issue));
      return true;
    }
    const norm = normalizeSubjectName(name);
    if (!norm) {
      await renderScreen(env, msg.chat.id, messageId, inputPrompt('➕ افزودن درس', 'نام درس را بفرست.', 'نام درس معتبر نیست.'));
      return true;
    }
    let subject = await dbApi.findExamSubjectByName(env.DB, msg.from.id, state.seriesId, norm);
    if (!subject) {
      const id = await dbApi.insertExamSubject(env.DB, msg.from.id, state.seriesId, name, norm, nowMs);
      subject = { id, name };
    }
    await showValuePrompt(env, msg.chat.id, msg.from.id, {
      step: 'enter_value', seriesId: state.seriesId, examId: state.examId, examDate: state.examDate,
      subjectId: subject.id, subjectName: subject.name,
      kind: state.mode === 'percentage' ? 'percentage' : 'subject',
      messageId,
    }, nowMs);
    return true;
  }

  if (state.step === 'enter_value') {
    const value = state.kind === 'percentage' ? parseExamPercentage(text) : parseExamScore(text);
    if (value === null) {
      await showValuePrompt(env, msg.chat.id, msg.from.id, state, nowMs,
        state.kind === 'percentage' ? 'درصد باید عددی بین ۰ تا ۱۰۰ باشد.' : 'مقدار تراز باید یک عدد معتبر باشد.');
      return true;
    }
    let existingValue;
    if (state.kind === 'total') {
      const existing = await dbApi.getExamTotalScore(env.DB, msg.from.id, state.examId);
      existingValue = existing ? Number(existing.score) : undefined;
    } else if (state.kind === 'percentage') {
      const existing = await dbApi.getExamSubjectPercentage(env.DB, msg.from.id, state.examId, state.subjectId);
      existingValue = existing ? Number(existing.percentage) : undefined;
    } else {
      const existing = await dbApi.getExamSubjectScore(env.DB, msg.from.id, state.examId, state.subjectId);
      existingValue = existing ? Number(existing.score) : undefined;
    }
    await showValueReview(env, msg.chat.id, msg.from.id, { ...state, value, existingValue }, nowMs);
    return true;
  }

  return false;
}

export async function handleExamCallback(env, query, nowMs) {
  const chat = query.message?.chat;
  const userId = query.from?.id;
  const data = typeof query.data === 'string' ? query.data : '';
  const messageId = query.message?.message_id;
  if (!chat || chat.type !== 'private' || !Number.isSafeInteger(userId) || !data.startsWith('exam:')) {
    if (query.id) await answerCallbackQuery(env, query.id, 'بخش آزمون‌ها فقط در گفت‌وگوی خصوصی است.', true);
    return true;
  }

  await dbApi.ensureUser(env.DB, userId, query.from.first_name || 'کاربر', true, nowMs);
  const parts = data.split(':');
  try {
    if (data === 'exam:close') {
      await dbApi.clearExamInteraction(env.DB, userId, chat.id);
      await renderScreen(env, chat.id, messageId, makeScreen('📝 بخش آزمون‌ها بسته شد',
        '<p>برای باز کردن دوبارهٔ این بخش، /exams را بفرست.</p>'));
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (data === 'exam:main') {
      await dbApi.clearExamInteraction(env.DB, userId, chat.id);
      await showExamMenu(env, chat.id, userId, nowMs, messageId);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (data === 'exam:cancel') {
      const state = await getFreshInteraction(env, userId, chat.id, nowMs);
      await dbApi.clearExamInteraction(env.DB, userId, chat.id);
      if (state?.seriesId) {
        await showSeriesMenu(env, chat.id, userId, state.seriesId, messageId, 'عملیات لغو شد.');
      } else {
        await showExamMenu(env, chat.id, userId, nowMs, messageId, 'عملیات لغو شد.');
      }
      await answerCallbackQuery(env, query.id, 'عملیات لغو شد.');
      return true;
    }

    if (data === 'exam:addseries') {
      await setState(env, userId, chat.id, { step: 'add_series_name', messageId }, nowMs);
      await renderScreen(env, chat.id, messageId,
        inputPrompt('➕ افزودن سری آزمون', 'نام سری آزمون جدید را بفرست. برای مثال: آزمون‌های کانون'));
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (data === 'exam:save') {
      const state = await getFreshInteraction(env, userId, chat.id, nowMs);
      if (!state || state.step !== 'enter_value' || !Number.isFinite(state.value)) {
        await answerCallbackQuery(env, query.id, 'این اطلاعات منقضی شده است. دوباره شروع کن.', true);
        await showExamMenu(env, chat.id, userId, nowMs, messageId);
        return true;
      }
      if (state.kind === 'total') {
        await dbApi.upsertExamTotalScore(env.DB, userId, state.seriesId, state.examId, state.value, nowMs);
      } else if (state.kind === 'percentage') {
        await dbApi.upsertExamSubjectPercentage(env.DB, userId, state.seriesId, state.examId, state.subjectId, state.value, nowMs);
      } else {
        await dbApi.upsertExamSubjectScore(env.DB, userId, state.seriesId, state.examId, state.subjectId, state.value, nowMs);
      }
      await dbApi.clearExamInteraction(env.DB, userId, chat.id);
      await showSeriesMenu(env, chat.id, userId, state.seriesId, messageId, 'اطلاعات آزمون با موفقیت ذخیره شد.');
      await answerCallbackQuery(env, query.id, 'اطلاعات ذخیره شد.');
      return true;
    }

    if (parts[1] === 'series' && parts.length === 3) {
      await dbApi.clearExamInteraction(env.DB, userId, chat.id);
      await showSeriesMenu(env, chat.id, userId, Number(parts[2]), messageId);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'reports' && parts.length === 3) {
      const seriesId = Number(parts[2]);
      if (!await dbApi.findExamSeries(env.DB, userId, seriesId)) {
        await answerCallbackQuery(env, query.id, 'سری آزمون معتبر نیست.', true);
        return true;
      }
      await showReportTypeMenu(env, chat.id, seriesId, messageId);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if ((parts[1] === 'scorereport' || parts[1] === 'pctreport') && (parts.length === 3 || parts.length === 4)) {
      const seriesId = Number(parts[2]);
      const page = parts.length === 4 ? Number(parts[3]) : 0;
      if (!Number.isSafeInteger(page) || page < 0 || !await dbApi.findExamSeries(env.DB, userId, seriesId)) {
        await answerCallbackQuery(env, query.id, 'درخواست گزارش معتبر نیست.', true);
        return true;
      }
      if (parts[1] === 'scorereport') {
        await showScoreReport(env, chat.id, userId, seriesId, messageId, page);
      } else {
        await showPercentageReport(env, chat.id, userId, seriesId, messageId, page);
      }
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'visual' && parts.length === 3) {
      const seriesId = Number(parts[2]);
      const series = await dbApi.findExamSeries(env.DB, userId, seriesId);
      if (!Number.isSafeInteger(seriesId) || seriesId <= 0 || !series) {
        await answerCallbackQuery(env, query.id, 'سری آزمون معتبر نیست.', true);
        return true;
      }

      await answerCallbackQuery(env, query.id, 'در حال آماده‌سازی فایل گزارش...');
      try {
        const [exams, scoreReport, percentageRows] = await Promise.all([
          dbApi.listExams(env.DB, userId, seriesId),
          dbApi.listExamScoreReport(env.DB, userId, seriesId),
          dbApi.listExamPercentageReport(env.DB, userId, seriesId),
        ]);
        const themePreferences = await dbApi.getUserThemePreferences(env.DB, userId);
        const html = buildExamReportHtml({
          seriesName: series.name,
          exams,
          scoreReport,
          percentageRows,
          themePreferences,
        });
        await sendDocument(
          env,
          chat.id,
          html,
          `yptt-exam-report-${seriesId}.html`,
          `گزارش کامل آزمون‌های ${series.name}`,
          'text/html; charset=utf-8',
          messageId,
        );
        await renderScreen(env, chat.id, messageId, makeScreen(
          '📄 فایل گزارش آماده شد',
          `<p>گزارش کامل سری <b>${escapeHtml(series.name)}</b> به‌صورت فایل HTML ارسال شد.</p><p>فایل را باز کن تا نمودارها و جدول‌های کامل را ببینی.</p>`,
          [backButton(`exam:reports:${seriesId}`)],
        ));
      } catch (err) {
        console.error(`exam HTML report delivery failed: ${err.message}`);
        await renderScreen(env, chat.id, messageId, makeScreen(
          '⚠️ ارسال گزارش ناموفق بود',
          '<p>ساخت یا ارسال فایل گزارش با خطا مواجه شد. دوباره تلاش کن.</p>',
          [backButton(`exam:reports:${seriesId}`)],
        ));
      }
      return true;
    }

    if (parts[1] === 'add' && parts.length === 3) {
      const seriesId = Number(parts[2]);
      if (!await dbApi.findExamSeries(env.DB, userId, seriesId)) {
        await answerCallbackQuery(env, query.id, 'سری آزمون معتبر نیست.', true);
        return true;
      }
      await showAddInfoMenu(env, chat.id, seriesId, messageId);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'newdate' && parts.length === 4) {
      const seriesId = Number(parts[2]);
      const mode = parts[3];
      if (!['exam', 'total', 'subject', 'percentage'].includes(mode) || !await dbApi.findExamSeries(env.DB, userId, seriesId)) {
        await answerCallbackQuery(env, query.id, 'سری یا عملیات معتبر نیست.', true);
        return true;
      }
      await setState(env, userId, chat.id, { step: 'add_exam_date', seriesId, mode, messageId }, nowMs);
      await renderScreen(env, chat.id, messageId,
        inputPrompt('📅 تاریخ آزمون', 'تاریخ را با قالب ۱۴۰۵/۰۹/۰۱ یا 2025-12-01 بفرست.'));
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'showdatemode' && parts.length === 4) {
      const seriesId = Number(parts[2]);
      const mode = parts[3];
      if (!['total', 'subject', 'percentage'].includes(mode) || !await dbApi.findExamSeries(env.DB, userId, seriesId)) {
        await answerCallbackQuery(env, query.id, 'سری یا عملیات معتبر نیست.', true);
        return true;
      }
      await showDateMenu(env, chat.id, userId, seriesId, mode, messageId, 0);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'dates' && parts.length === 5) {
      const seriesId = Number(parts[2]);
      const mode = parts[3];
      const page = Number(parts[4]);
      if (!['total', 'subject', 'percentage'].includes(mode) || !Number.isSafeInteger(page) || page < 0
        || !await dbApi.findExamSeries(env.DB, userId, seriesId)) {
        await answerCallbackQuery(env, query.id, 'درخواست معتبر نیست.', true);
        return true;
      }
      await showDateMenu(env, chat.id, userId, seriesId, mode, messageId, page);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'date' && parts.length === 5) {
      const seriesId = Number(parts[2]);
      const examId = Number(parts[3]);
      const mode = parts[4];
      const exam = await dbApi.findExam(env.DB, userId, seriesId, examId);
      if (!exam || !['total', 'subject', 'percentage'].includes(mode)) {
        await answerCallbackQuery(env, query.id, 'آزمون یا عملیات معتبر نیست.', true);
        return true;
      }
      if (mode === 'total') {
        await setValueInputState(env, chat.id, userId, messageId, seriesId, exam, 'total', nowMs);
      } else {
        await showSubjectMenu(env, chat.id, userId, seriesId, examId, mode, messageId, 0);
      }
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'subjects' && parts.length === 6) {
      const seriesId = Number(parts[2]);
      const examId = Number(parts[3]);
      const mode = parts[4];
      const page = Number(parts[5]);
      if (!['subject', 'percentage'].includes(mode) || !Number.isSafeInteger(page) || page < 0
        || !await dbApi.findExam(env.DB, userId, seriesId, examId)) {
        await answerCallbackQuery(env, query.id, 'درخواست معتبر نیست.', true);
        return true;
      }
      await showSubjectMenu(env, chat.id, userId, seriesId, examId, mode, messageId, page);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'subject' && parts.length === 6) {
      const seriesId = Number(parts[2]);
      const examId = Number(parts[3]);
      const subjectId = Number(parts[4]);
      const mode = parts[5];
      const exam = await dbApi.findExam(env.DB, userId, seriesId, examId);
      const subject = await dbApi.findExamSubject(env.DB, userId, seriesId, subjectId);
      if (!exam || !subject || !['subject', 'percentage'].includes(mode)) {
        await answerCallbackQuery(env, query.id, 'درس یا آزمون معتبر نیست.', true);
        return true;
      }
      await showValuePrompt(env, chat.id, userId, {
        step: 'enter_value', seriesId, examId, examDate: exam.exam_date,
        subjectId, subjectName: subject.name, kind: mode === 'percentage' ? 'percentage' : 'subject',
        messageId,
      }, nowMs);
      await answerCallbackQuery(env, query.id);
      return true;
    }

    if (parts[1] === 'newsubject' && parts.length === 5) {
      const seriesId = Number(parts[2]);
      const examId = Number(parts[3]);
      const mode = parts[4];
      const exam = await dbApi.findExam(env.DB, userId, seriesId, examId);
      if (!exam || !['subject', 'percentage'].includes(mode)) {
        await answerCallbackQuery(env, query.id, 'آزمون یا عملیات معتبر نیست.', true);
        return true;
      }
      await setState(env, userId, chat.id, {
        step: 'add_subject_name', seriesId, examId, examDate: exam.exam_date, mode, messageId,
      }, nowMs);
      await renderScreen(env, chat.id, messageId,
        inputPrompt('➕ افزودن درس', 'نام درس جدید را بفرست.'));
      await answerCallbackQuery(env, query.id);
      return true;
    }
  } catch (err) {
    console.error(`exam callback failed: ${err.message}`);
    await answerCallbackQuery(env, query.id, 'اجرای درخواست با خطا مواجه شد. دوباره تلاش کن.', true);
    return true;
  }

  await answerCallbackQuery(env, query.id, 'این دکمه معتبر نیست.', true);
  return true;
}
