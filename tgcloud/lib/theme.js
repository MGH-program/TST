// Per-user theme settings and the self-contained theme preview document.
import * as dbApi from './database.js';
import { sendDocument, sendMessage, answerCallbackQuery, editMessageReplyMarkup } from './telegram.js';
import { buildReportHtml } from './report-html.js';
import {
  THEMES,
  COLOR_MODES,
  normalizeThemePreferences,
  buildAllThemeVariantsCss,
  getThemeLabel,
  getThemeSwatches,
} from './theme-presets.js';
import { localDateStr } from './util.js';
import { dateRange, shiftDate, saturdayFirstWeekdayIndex, saturdayWeekStartDate } from './report-data.js';

const WEEK_LABELS = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];

function sampleReportData(nowMs) {
  const endDate = localDateStr(nowMs, 'Asia/Tehran');
  const startDate = shiftDate(endDate, -6);
  const dailySeconds = [9200, 13600, 6800, 15400, 11200, 17400, 12800];
  const subjects = [
    { name: 'ریاضیات', seconds: 29200, color: 'var(--s1)' },
    { name: 'فیزیک', seconds: 21400, color: 'var(--s2)' },
    { name: 'شیمی', seconds: 16800, color: 'var(--s3)' },
    { name: 'هندسه', seconds: 9000, color: 'var(--s4)' },
  ];
  const dailySubjectsValues = [
    [4200, 2600, 1500, 900],
    [5200, 3900, 2900, 1600],
    [2600, 2100, 1400, 700],
    [6100, 4300, 3300, 1700],
    [4700, 3300, 2200, 1000],
    [7200, 5100, 3400, 1700],
    [5200, 4100, 2100, 1400],
  ];
  const weekdayFor = saturdayFirstWeekdayIndex;
  const daily = dailySeconds.map((seconds, index) => {
    const date = shiftDate(startDate, index);
    return { label: WEEK_LABELS[weekdayFor(date)], seconds };
  });
  const dailySubjects = dailySubjectsValues.map((values, index) => {
    const date = shiftDate(startDate, index);
    return { label: WEEK_LABELS[weekdayFor(date)], values };
  });
  const calendarStart = saturdayWeekStartDate(shiftDate(endDate, -34));
  const recentByDate = new Map(dailySeconds.map((seconds, index) => [shiftDate(startDate, index), seconds]));
  const calendarDays = dateRange(calendarStart, endDate).map((date) => {
    const weekdayIndex = weekdayFor(date);
    const seconds = recentByDate.has(date)
      ? recentByDate.get(date)
      : [0, 3600, 0, 7200, 4500, 0, 9800][weekdayIndex];
    return { date, label: WEEK_LABELS[weekdayIndex], seconds, weekdayIndex };
  });
  const hourlySeconds = Array.from({ length: 24 }, (_, hour) => {
    const peaks = { 7: 1200, 8: 2600, 9: 1700, 10: 900, 14: 1300, 15: 2800, 16: 2100, 19: 1800, 20: 3300, 21: 2200 };
    return peaks[hour] || 0;
  });

  return {
    title: 'پیش‌نمایش پوسته‌های گزارش YPTT',
    periodLabel: 'داده‌های آزمایشی · ۷ روز اخیر',
    sessions: 26,
    recentSevenDays: dailySeconds,
    subjects,
    dailySubjects,
    hourlySeconds,
    daily,
    calendarDays,
    groupData: {
      people: [
        { name: 'علی', totalSeconds: 68400, sessionCount: 18 },
        { name: 'سارا', totalSeconds: 52200, sessionCount: 15 },
        { name: 'محمدرضا', totalSeconds: 39600, sessionCount: 12 },
      ],
      subjectRankings: [
        { name: 'ریاضیات', people: [{ name: 'علی', seconds: 25200 }, { name: 'سارا', seconds: 19800 }, { name: 'محمدرضا', seconds: 14400 }] },
        { name: 'فیزیک', people: [{ name: 'سارا', seconds: 18000 }, { name: 'علی', seconds: 16200 }, { name: 'محمدرضا', seconds: 12600 }] },
      ],
    },
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildPreviewToolbar(preferences) {
  const themes = THEMES.map((theme) => {
    const swatches = getThemeSwatches(theme.id, preferences.mode);
    const dots = swatches.map((color) => `<i style="background:${color}"></i>`).join('');
    return `<button type="button" class="theme-choice${preferences.theme === theme.id ? ' is-active' : ''}" data-theme-choice="${theme.id}" aria-pressed="${preferences.theme === theme.id ? 'true' : 'false'}"><span class="theme-choice-dots">${dots}</span><span>${escapeHtml(theme.label)}</span></button>`;
  }).join('');
  const modes = COLOR_MODES.map((mode) =>
    `<button type="button" class="mode-choice${preferences.mode === mode.id ? ' is-active' : ''}" data-mode-choice="${mode.id}" aria-pressed="${preferences.mode === mode.id ? 'true' : 'false'}">${mode.buttonLabel}</button>`,
  ).join('');
  return `<section class="theme-preview-toolbar" aria-label="تنظیمات پیش‌نمایش پوسته">
    <div class="theme-preview-toolbar-head"><div><strong>پیش‌نمایش پوسته‌ها</strong><span>۵ پوسته · دو حالت شب و روز</span></div><b>داده‌های نمونه</b></div>
    <div class="theme-choice-list">${themes}</div>
    <div class="mode-choice-list">${modes}</div>
    <p>برای مقایسه، پوسته یا حالت رنگ را انتخاب کن. این فایل هیچ تغییری در تنظیمات ذخیره‌شدهٔ بات ایجاد نمی‌کند.</p>
  </section>`;
}

const PREVIEW_CSS = `
.theme-preview-toolbar{width:min(100%,960px);margin:14px auto 18px;padding:14px;border:1px solid var(--line);border-radius:var(--panel-radius,16px);background:var(--panel-bg,var(--panel));box-shadow:var(--panel-shadow);color:var(--text);font-family:'Vazirmatn',Tahoma,'Segoe UI',sans-serif}
.theme-preview-toolbar-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.theme-preview-toolbar-head div{display:grid;gap:2px}.theme-preview-toolbar-head strong{font-size:15px}.theme-preview-toolbar-head span,.theme-preview-toolbar-head>b{font-size:10px;color:var(--muted)}
.theme-preview-toolbar-head>b{padding:3px 8px;border:1px solid var(--line);border-radius:999px;white-space:nowrap}
.theme-choice-list{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:7px}
.theme-choice,.mode-choice{min-width:0;display:flex;align-items:center;justify-content:center;gap:7px;padding:9px 7px;border:1px solid var(--line);border-radius:var(--table-radius,10px);background:var(--panel-soft);color:var(--text-soft);font:inherit;font-size:11px;cursor:pointer;transition:border-color .15s,background .15s,transform .15s}
.theme-choice:hover,.mode-choice:hover{border-color:var(--accent);transform:translateY(-1px)}
.theme-choice.is-active,.mode-choice.is-active{border-color:var(--accent);background:var(--row-hover);color:var(--text);font-weight:750;box-shadow:inset 0 0 0 1px var(--accent)}
.theme-choice-dots{display:flex;gap:2px;flex:0 0 auto}.theme-choice-dots i{width:7px;height:7px;border-radius:50%;border:1px solid rgba(120,130,145,.24)}
.mode-choice-list{display:flex;gap:7px;margin-top:8px}.mode-choice{min-width:112px}
.theme-preview-toolbar p{margin:9px 2px 0;color:var(--muted);font-size:10px}
.theme-preview-exam{margin-top:14px}
.theme-preview-exam .section-head{margin-bottom:10px}
.theme-preview-exam .section-head h2{margin:0;font-size:15px}
.theme-preview-exam .rank-table{font-size:11px}
@media(max-width:700px){.theme-preview-toolbar{margin:8px auto 14px;padding:11px}.theme-choice-list{grid-template-columns:repeat(2,minmax(0,1fr))}.theme-choice{justify-content:flex-start}.theme-choice:last-child{grid-column:1/-1}.theme-preview-toolbar-head{align-items:flex-start}.theme-preview-exam .table-wrap{overflow-x:auto}}
`;

function buildSampleExamTable() {
  return `<section class="panel theme-preview-exam"><div class="section-head"><h2>نمونه جدول آزمون‌ها</h2><span class="section-caption">ساختار گزارش آزمون</span></div>
  <div class="table-wrap"><table class="rank-table"><thead><tr><th>تاریخ</th><th>تراز کل</th><th>ریاضی</th><th>فیزیک</th><th>شیمی</th></tr></thead><tbody>
  <tr><td class="date-cell">۱۴۰۵/۰۹/۰۱</td><td class="total-cell">۶۴۸۰</td><td>۶۹٪</td><td>۵۸٪</td><td>۷۴٪</td></tr>
  <tr><td class="date-cell">۱۴۰۵/۰۹/۱۵</td><td class="total-cell">۶۷۲۰</td><td>۷۶٪</td><td>۶۲٪</td><td>۷۰٪</td></tr>
  <tr><td class="date-cell">۱۴۰۵/۰۹/۲۹</td><td class="total-cell">۶۹۱۰</td><td>۸۱٪</td><td>۶۸٪</td><td>۷۷٪</td></tr>
  </tbody></table></div></section>`;
}

export function buildThemePreviewHtml(currentPreferences = {}, nowMs = Date.now()) {
  const preferences = normalizeThemePreferences(currentPreferences);
  const themeSwatches = Object.fromEntries(THEMES.map((theme) => [theme.id, {
    dark: getThemeSwatches(theme.id, 'dark'),
    light: getThemeSwatches(theme.id, 'light'),
  }]));
  let html = buildReportHtml({
    ...sampleReportData(nowMs),
    themePreferences: preferences,
  });
  // The preview is intentionally independent of network resources. The report
  // template itself and all chart scripts are already embedded in the file.
  html = html
    .replace(/<link rel="preconnect"[^>]*>\s*/g, '')
    .replace(/<link href="https:\/\/fonts\.googleapis\.com[^"]*"[^>]*>\s*/g, '')
    .replace('</style>', `${buildAllThemeVariantsCss()}${PREVIEW_CSS}</style>`)
    .replace('<body>', `<body>${buildPreviewToolbar(preferences)}`)
    .replace('</main>', `${buildSampleExamTable()}</main>`)
    .replace('</body>', `<script>
(() => {
  const root = document.documentElement;
  const modes = ['dark', 'light'];
  const themes = ${JSON.stringify(THEMES.map((item) => item.id))};
  const themeSwatches = ${JSON.stringify(themeSwatches)};
  const apply = () => {
    document.querySelectorAll('[data-theme-choice]').forEach((button) => {
      const themeId = button.dataset.themeChoice;
      const active = themeId === root.dataset.theme;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
      const colors = themeSwatches[themeId]?.[root.dataset.mode] || [];
      button.querySelectorAll('.theme-choice-dots i').forEach((dot, index) => {
        dot.style.background = colors[index] || 'transparent';
      });
    });
    document.querySelectorAll('[data-mode-choice]').forEach((button) => {
      const active = button.dataset.modeChoice === root.dataset.mode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.content = root.dataset.mode;
    const color = getComputedStyle(root).getPropertyValue('--bg').trim();
    const themeColor = document.querySelector('meta[name="theme-color"]');
    if (themeColor) themeColor.content = color;
  };
  document.querySelectorAll('[data-theme-choice]').forEach((button) => button.addEventListener('click', () => {
    const next = button.dataset.themeChoice;
    if (themes.includes(next)) root.dataset.theme = next;
    apply();
  }));
  document.querySelectorAll('[data-mode-choice]').forEach((button) => button.addEventListener('click', () => {
    const next = button.dataset.modeChoice;
    if (modes.includes(next)) root.dataset.mode = next;
    apply();
  }));
  apply();
})();
</script></body>`);
  return html;
}

export function buildThemeSettingsKeyboard(userId, preferences) {
  const current = normalizeThemePreferences(preferences);
  const themeRows = [
    THEMES.slice(0, 2),
    THEMES.slice(2, 4),
    THEMES.slice(4, 5),
  ].map((row) => row.map((theme) => ({
    text: `${current.theme === theme.id ? '✓ ' : ''}${theme.label}`,
    callback_data: `theme:t:${userId}:${theme.id}`,
  })));
  const modeRow = COLOR_MODES.map((mode) => ({
    text: `${current.mode === mode.id ? '✓ ' : ''}${mode.buttonLabel}`,
    callback_data: `theme:m:${userId}:${mode.id}`,
  }));
  return { inline_keyboard: [...themeRows, modeRow] };
}

export async function sendThemeSettings(env, chatId, userId, nowMs = Date.now()) {
  const preferences = normalizeThemePreferences(await dbApi.getUserThemePreferences(env.DB, userId));
  const preview = buildThemePreviewHtml(preferences, nowMs);
  await sendDocument(
    env,
    chatId,
    preview,
    'theme-preview.html',
    '🎨 پیش‌نمایش آفلاین ۵ پوستهٔ گزارش YPTT · داده‌های داخل فایل آزمایشی هستند.',
    'text/html; charset=utf-8',
  );
  await sendMessage(
    env,
    chatId,
    '🎨 <b>تنظیم پوستهٔ گزارش‌ها</b>\n\nپوسته و حالت شب/روز را انتخاب کن. این تنظیم فقط برای حساب خودت ذخیره می‌شود و روی گزارش‌های HTML بعدی اعمال خواهد شد. انتخاب فعلی با ✓ مشخص است.',
    buildThemeSettingsKeyboard(userId, preferences),
  );
  return preferences;
}

export async function handleThemeCallback(env, query, nowMs = Date.now()) {
  const chat = query.message?.chat;
  const clickerId = query.from?.id;
  const messageId = query.message?.message_id;
  const data = typeof query.data === 'string' ? query.data : '';
  const match = /^theme:(t|m):(\d+):([a-z_]+)$/.exec(data);
  if (!match || !chat || chat.type !== 'private' || !Number.isSafeInteger(clickerId)
    || Number(chat.id) !== clickerId || Number(match[2]) !== clickerId) {
    await answerCallbackQuery(env, query.id, 'این تنظیمات فقط برای صاحب پیام در گفت‌وگوی خصوصی قابل استفاده است.', true);
    return true;
  }

  const preferences = normalizeThemePreferences(await dbApi.getUserThemePreferences(env.DB, clickerId));
  let next = { ...preferences };
  if (match[1] === 't') {
    if (!THEMES.some((theme) => theme.id === match[3])) {
      await answerCallbackQuery(env, query.id, 'پوستهٔ انتخاب‌شده معتبر نیست.', true);
      return true;
    }
    next.theme = match[3];
  } else {
    if (!COLOR_MODES.some((mode) => mode.id === match[3])) {
      await answerCallbackQuery(env, query.id, 'حالت رنگ انتخاب‌شده معتبر نیست.', true);
      return true;
    }
    next.mode = match[3];
  }

  await dbApi.setUserThemePreferences(env.DB, clickerId, next.theme, next.mode, nowMs);
  if (Number.isSafeInteger(messageId)) {
    try {
      await editMessageReplyMarkup(env, chat.id, messageId, buildThemeSettingsKeyboard(clickerId, next));
    } catch (err) {
      console.warn(`theme keyboard refresh failed for user ${clickerId}: ${err.message}`);
    }
  }

  const selection = `${getThemeLabel(next.theme)} · حالت ${next.mode === 'dark' ? 'شب' : 'روز'}`;
  await answerCallbackQuery(env, query.id, `ذخیره شد: ${selection}`);
  return true;
}
