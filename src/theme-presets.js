// Shared theme tokens for every YPTT HTML report.
// Themes are rendered from one report template; only CSS variables and a few
// structural tokens change. The original report appearance remains the default.

export const DEFAULT_THEME = 'current';
export const DEFAULT_COLOR_MODE = 'dark';

export const THEMES = [
  { id: 'current', label: 'حالت فعلی', shortLabel: 'فعلی', sourceFile: null },
  { id: 'midnight_blue', label: 'Midnight Blue', shortLabel: 'Midnight', sourceFile: '03-glassmorphism.html' },
  { id: 'deep_teal', label: 'Deep Teal', shortLabel: 'Teal', sourceFile: '07-independent-creative-choice.html' },
  { id: 'graphite', label: 'Graphite', shortLabel: 'Graphite', sourceFile: '06-neo-brutalism.html' },
  { id: 'clean_light', label: 'Clean Light', shortLabel: 'Clean', sourceFile: '01-flat-bright.html' },
];

export const COLOR_MODES = [
  { id: 'dark', label: 'شب', buttonLabel: '🌙 حالت شب' },
  { id: 'light', label: 'روز', buttonLabel: '☀️ حالت روز' },
];

const PALETTES = {
  current: {
    dark: {
      bg: '#101318', panel: '#171b21', panelBg: '#171b21', panelSoft: '#21262e', line: '#262c36',
      text: '#e7eaee', textSoft: '#c2c9d2', muted: '#98a1ad', accent: '#5b8def', cyan: '#5b8def',
      green: '#2dd4bf', barA: '#5b8def', barB: '#2dd4bf', barGlow: 'rgba(91,141,239,.16)',
      grid: '#242a33', axis: '#98a1ad', dateLabel: '#8b939f', totalLine: '#438fd2',
      pointFill: '#171b21', pointStroke: '#5b8def', halo: '#171b21',
      colors: ['#6d9eff', '#2dd4bf', '#f59e0b', '#c084fc', '#fb7185', '#a3e635', '#22d3ee', '#f97316', '#8b939f'],
      heat: ['#174b48', '#176a63', '#218d80', '#43b8a5'],
      activeNoteBorder: 'rgba(45,212,191,.25)', activeNoteBg: 'rgba(45,212,191,.08)', activeNoteText: '#8ee8d8',
      missingColor: '#66717f', percentageColor: '#9bbaff',
      sampleBadgeBorder: 'rgba(91,141,239,.28)', sampleBadgeBg: 'rgba(91,141,239,.09)', sampleBadgeText: '#9bbaff',
      bgImage: 'radial-gradient(ellipse at 12% 0%,rgba(71,92,122,.12) 0,transparent 36%)',
      overlay: 'radial-gradient(circle,rgba(231,234,238,.05) 1px,transparent 1.3px)', overlaySize: '16px 16px',
      rowAlt: 'rgba(255,255,255,.018)', rowHover: 'rgba(91,141,239,.055)', chartSurface: 'linear-gradient(180deg,rgba(255,255,255,.018),rgba(255,255,255,.006))',
      cardShadow: '3px 3px 0 rgba(0,0,0,.5)', panelShadow: '4px 4px 0 rgba(0,0,0,.55)',
      metricRadius: '17px', panelRadius: '19px', tableRadius: '12px', borderWidth: '1px', blur: '0px',
    },
    light: {
      bg: '#f4f6fa', panel: '#ffffff', panelBg: '#ffffff', panelSoft: '#e9eef5', line: '#d8e0ea',
      text: '#182333', textSoft: '#34445a', muted: '#68778b', accent: '#3678c8', cyan: '#267e9b',
      green: '#168b70', barA: '#3678c8', barB: '#19a38b', barGlow: 'transparent',
      grid: '#d8e0ea', axis: '#68778b', dateLabel: '#506179', totalLine: '#3678c8',
      pointFill: '#ffffff', pointStroke: '#3678c8', halo: '#ffffff',
      colors: ['#3678c8', '#19a38b', '#dd8c2f', '#9066c6', '#d96b86', '#65a34e', '#209bb8', '#cf713d', '#738096'],
      heat: ['#dcebe8', '#a9d6cb', '#64b9a8', '#268b79'],
      activeNoteBorder: 'rgba(22,139,112,.25)', activeNoteBg: 'rgba(22,139,112,.08)', activeNoteText: '#168b70',
      bgImage: 'none', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(20,40,65,.025)',
      rowHover: 'rgba(54,120,200,.07)', chartSurface: 'linear-gradient(180deg,rgba(20,40,65,.02),rgba(20,40,65,.005))',
      cardShadow: '0 2px 8px rgba(25,45,75,.05)', panelShadow: '0 3px 12px rgba(25,45,75,.06)',
      metricRadius: '16px', panelRadius: '18px', tableRadius: '12px', borderWidth: '1px', blur: '0px',
    },
  },
  midnight_blue: {
    dark: {
      // High-chroma electric blue/cyan palette with translucent glass surfaces.
      bg: '#030D24', panel: 'rgba(8,27,67,.80)', panelBg: 'rgba(8,27,67,.80)', panelSoft: 'rgba(22,51,111,.88)', line: 'rgba(125,170,255,.46)',
      text: '#F7FAFF', textSoft: '#DDE9FF', muted: '#AEC4F2', accent: '#527BFF', cyan: '#00D9FF', green: '#00EFC0',
      barA: '#527BFF', barB: '#00D9FF', barGlow: 'rgba(0,217,255,.34)', grid: 'rgba(151,190,255,.30)',
      axis: '#AEC4F2', dateLabel: '#DDE9FF', totalLine: '#5B8CFF', pointFill: '#10275C', pointStroke: '#E1EBFF', halo: '#193875',
      colors: ['#527BFF', '#00EFC0', '#FF9F1C', '#C77DFF', '#FF4F9A', '#A8F000', '#00D9FF', '#FF7139', '#C5D6FF'],
      heat: ['#12366D', '#155AA1', '#087FC2', '#00BFD8'],
      bgImage: 'radial-gradient(55% 45% at 10% 5%,rgba(55,91,255,.38),transparent 65%),radial-gradient(50% 40% at 95% 15%,rgba(0,217,255,.25),transparent 65%),linear-gradient(135deg,#030D24,#10265B 55%,#062E48)',
      overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(255,255,255,.045)', rowHover: 'rgba(82,123,255,.16)',
      chartSurface: 'linear-gradient(135deg,rgba(22,51,111,.62),rgba(4,17,45,.34))',
      cardShadow: '0 10px 28px rgba(0,0,0,.30),inset 0 1px 0 rgba(255,255,255,.12)',
      panelShadow: '0 12px 30px rgba(0,0,0,.34),inset 0 1px 0 rgba(255,255,255,.12)',
      metricRadius: '18px', panelRadius: '20px', tableRadius: '14px', borderWidth: '1px', blur: '8px',
    },
    light: {
      bg: '#DCE8FF', panel: 'rgba(255,255,255,.84)', panelBg: 'rgba(255,255,255,.84)', panelSoft: 'rgba(224,235,255,.90)', line: 'rgba(56,91,209,.34)',
      text: '#101B42', textSoft: '#263A70', muted: '#435B94', accent: '#244CFF', cyan: '#007DFF', green: '#008D78',
      barA: '#244CFF', barB: '#00AEEB', barGlow: 'rgba(36,76,255,.27)', grid: '#A8BCEB', axis: '#435B94',
      dateLabel: '#263A70', totalLine: '#172D79', pointFill: '#FFFFFF', pointStroke: '#172D79', halo: '#EEF3FF',
      colors: ['#244CFF', '#00A98A', '#8A35E8', '#F08A00', '#E52F85', '#268A16', '#007DFF', '#E84D24', '#405A91'],
      heat: ['#C6D8FF', '#8DABFF', '#527BFF', '#244CFF'],
      bgImage: 'radial-gradient(55% 45% at 10% 5%,rgba(36,76,255,.30),transparent 65%),radial-gradient(50% 40% at 95% 15%,rgba(0,174,235,.28),transparent 65%),radial-gradient(60% 45% at 75% 100%,rgba(137,53,232,.18),transparent 65%),linear-gradient(135deg,#E7F0FF,#EAE8FF 55%,#DDF8F1)',
      overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(36,76,255,.045)', rowHover: 'rgba(36,76,255,.12)',
      chartSurface: 'linear-gradient(135deg,rgba(255,255,255,.90),rgba(215,230,255,.70))',
      cardShadow: '0 8px 24px rgba(36,76,255,.18),inset 0 1px 0 rgba(255,255,255,.95)',
      panelShadow: '0 8px 24px rgba(36,76,255,.18),inset 0 1px 0 rgba(255,255,255,.95)',
      metricRadius: '18px', panelRadius: '20px', tableRadius: '14px', borderWidth: '1px', blur: '8px',
    },
  },
  deep_teal: {
    dark: {
      bg: '#071d1c', panel: '#0e2927', panelBg: '#0e2927', panelSoft: '#173a36', line: '#2c5b52',
      text: '#e6f4ef', textSoft: '#c4ded6', muted: '#8fafa6', accent: '#55b6a2', cyan: '#7ac8d0', green: '#78c895',
      barA: '#398d83', barB: '#64c5b0', barGlow: 'rgba(76,190,160,.2)', grid: 'rgba(123,167,151,.22)', axis: '#8fafa6',
      dateLabel: '#c4ded6', totalLine: '#9ac9ac', pointFill: '#0e2927', pointStroke: '#b7e5d3', halo: '#173a36',
      colors: ['#69bba9', '#d18b62', '#a5b66d', '#d4b36b', '#bb8caa', '#56aaa5', '#bd786f', '#8b8b65', '#7c9db1'],
      heat: ['#1b413b', '#286a5c', '#348c74', '#5aa987'],
      bgImage: 'linear-gradient(rgba(111,170,151,.055) 1px,transparent 1px),linear-gradient(90deg,rgba(111,170,151,.055) 1px,transparent 1px),radial-gradient(ellipse at 80% 0%,rgba(47,126,108,.18),transparent 52%)',
      bgSize: '26px 26px,26px 26px,auto', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(255,255,255,.025)', rowHover: 'rgba(85,182,162,.09)',
      chartSurface: 'linear-gradient(180deg,rgba(111,170,151,.05),rgba(111,170,151,.015))',
      cardShadow: '0 2px 0 rgba(0,0,0,.22)', panelShadow: '0 2px 0 rgba(0,0,0,.24)',
      metricRadius: '6px', panelRadius: '6px', tableRadius: '6px', borderWidth: '1px', blur: '0px',
    },
    light: {
      bg: '#eee5cf', panel: '#f7f1e0', panelBg: '#f7f1e0', panelSoft: '#e7dcc0', line: '#b8a785',
      text: '#2a2418', textSoft: '#46391f', muted: '#6a5c42', accent: '#2f6f5e', cyan: '#285a78', green: '#46662b',
      barA: '#285a78', barB: '#4d8aa8', barGlow: 'transparent', grid: '#c9b994', axis: '#6a5c42', dateLabel: '#46391f',
      totalLine: '#2a2418', pointFill: '#f7f1e0', pointStroke: '#2a2418', halo: '#f7f1e0',
      colors: ['#285a78', '#c2693a', '#6b8f3d', '#d9a43b', '#8a4f7d', '#3f9a94', '#a8483f', '#7b6a4f', '#5b6f8f'],
      heat: ['#d3cf9a', '#a9bd78', '#5f9a66', '#2c6b4f'],
      bgImage: 'linear-gradient(rgba(96,74,40,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(96,74,40,.08) 1px,transparent 1px)',
      bgSize: '26px 26px,26px 26px', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(96,74,40,.04)', rowHover: 'rgba(47,111,94,.08)',
      chartSurface: 'linear-gradient(180deg,rgba(96,74,40,.025),rgba(96,74,40,.005))',
      cardShadow: '0 2px 0 rgba(96,74,40,.14)', panelShadow: '0 2px 0 rgba(96,74,40,.14)',
      metricRadius: '3px', panelRadius: '3px', tableRadius: '3px', borderWidth: '1px', blur: '0px',
    },
  },
  graphite: {
    dark: {
      bg: '#17191D', panel: '#293241', panelBg: '#293241', panelSoft: '#39465A', line: '#758296',
      panelBgAlt: '#303D50', panelBgStrong: '#3B303A', metricBg1: '#324967', metricBg2: '#51392E', metricBg3: '#2E5143',
      cardStripHeight: '4px', cardStrip1: '#91A8FF', cardStrip2: '#FF9B55', cardStrip3: '#75C89B', cardStrip4: '#F2D36E', cardStrip5: '#B69CE8',
      text: '#F4F6FA', textSoft: '#DCE3ED', muted: '#B4BFCE', accent: '#91A8FF', cyan: '#8BC6DC', green: '#8ED2B2',
      barA: '#91A8FF', barB: '#75C6BF', barGlow: 'transparent', grid: 'rgba(210,218,228,.38)', axis: '#C0CAD8', dateLabel: '#E1E7EF',
      totalLine: '#F2D36E', pointFill: '#F2D36E', pointStroke: '#111316', halo: '#303D50',
      colors: ['#91A8FF', '#FF9B55', '#75C89B', '#F2D36E', '#E88AAD', '#B69CE8', '#62BFD2', '#D7DBE0', '#AAB5C4'],
      heat: ['#37485E', '#566F91', '#8BA8CE', '#C2D0E0'],
      bgImage: 'none', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(255,255,255,.055)', rowHover: 'rgba(145,168,255,.14)',
      chartSurface: '#354154', cardShadow: '4px 4px 0 #090A0C', panelShadow: '4px 4px 0 #090A0C',
      metricRadius: '0px', panelRadius: '0px', tableRadius: '0px', borderWidth: '2px', blur: '0px',
    },
    light: {
      bg: '#F6F0DF', panel: '#FFFDF5', panelBg: '#FFFDF5', panelSoft: '#FFE7A6', line: '#161616',
      panelBgAlt: '#E6EDFF', panelBgStrong: '#E2F3E8', metricBg1: '#DDE8FF', metricBg2: '#FFE3CE', metricBg3: '#DFF3E7',
      cardStripHeight: '4px', cardStrip1: '#2F55FF', cardStrip2: '#FF7A1A', cardStrip3: '#14A85A', cardStrip4: '#FFD23F', cardStrip5: '#8B5CF6',
      text: '#111111', textSoft: '#262626', muted: '#424242', accent: '#2F55FF', cyan: '#1738D6', green: '#0A6B36',
      barA: '#2F55FF', barB: '#00A875', barGlow: 'transparent', grid: 'rgba(10,10,10,.42)', axis: '#2A2A2A', dateLabel: '#252525',
      totalLine: '#0A0A0A', pointFill: '#FFD23F', pointStroke: '#0A0A0A', halo: '#FFFDF5',
      colors: ['#2F55FF', '#FF7A1A', '#14B866', '#FFD23F', '#FF4F8B', '#8B5CF6', '#00A8CF', '#2D2D2D', '#7C7C7C'],
      heat: ['#D6E2FF', '#A6BEFF', '#557DFF', '#101010'],
      bgImage: 'none', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(10,10,10,.045)', rowHover: 'rgba(47,85,255,.12)',
      chartSurface: '#F4F7FF', cardShadow: 'inset 0 0 0 1px #101010,4px 4px 0 #101010', panelShadow: 'inset 0 0 0 1px #101010,4px 4px 0 #101010',
      metricRadius: '0px', panelRadius: '0px', tableRadius: '0px', borderWidth: '2px', blur: '0px',
    },
  },
  clean_light: {
    dark: {
      bg: '#111C2C', panel: '#1D2D43', panelBg: '#1D2D43', panelSoft: '#2B405B', line: '#49617F',
      panelBgAlt: '#213851', panelBgStrong: '#263C4E', metricBg1: '#203D62', metricBg2: '#24473F', metricBg3: '#493650',
      cardStripHeight: '3px', cardStrip1: '#78A7F5', cardStrip2: '#55C3A2', cardStrip3: '#E7A65A', cardStrip4: '#AA91DF', cardStrip5: '#67B7D2',
      text: '#F0F5FC', textSoft: '#D0DCEC', muted: '#A8B9D0', accent: '#78A7F5', cyan: '#67B7D2', green: '#55C3A2',
      barA: '#78A7F5', barB: '#55C3A2', barGlow: 'transparent', grid: '#405672', axis: '#A8B9D0', dateLabel: '#D0DCEC',
      totalLine: '#78A7F5', pointFill: '#1D2D43', pointStroke: '#78A7F5', halo: '#263C4E',
      colors: ['#78A7F5', '#55C3A2', '#E7A65A', '#AA91DF', '#E28AA0', '#90BD73', '#67B7D2', '#D18B62', '#B5C1D0'],
      heat: ['#233E51', '#285D70', '#328B96', '#5AB7B2'],
      bgImage: 'none', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(255,255,255,.04)', rowHover: 'rgba(120,167,245,.12)',
      chartSurface: '#26384F', cardShadow: '0 5px 16px rgba(0,0,0,.22)', panelShadow: '0 6px 20px rgba(0,0,0,.24)',
      metricRadius: '12px', panelRadius: '14px', tableRadius: '10px', borderWidth: '1px', blur: '0px',
    },
    light: {
      bg: '#EDF4FF', panel: '#FFFFFF', panelBg: '#FFFFFF', panelSoft: '#E6EFFF', line: '#C6D8F0',
      panelBgAlt: '#EAF1FF', panelBgStrong: '#E5F7F1', metricBg1: '#E2EDFF', metricBg2: '#E3F7F0', metricBg3: '#FFF0DC',
      cardStripHeight: '3px', cardStrip1: '#2563EB', cardStrip2: '#0D9B78', cardStrip3: '#EA8A20', cardStrip4: '#8B5CF6', cardStrip5: '#0891B2',
      text: '#14233D', textSoft: '#304562', muted: '#5D718F', accent: '#2563EB', cyan: '#0369A1', green: '#087A4F',
      barA: '#2563EB', barB: '#0D9B78', barGlow: 'transparent', grid: '#D3DEEF', axis: '#5D718F', dateLabel: '#3B4D6E',
      totalLine: '#14233D', pointFill: '#FFFFFF', pointStroke: '#14233D', halo: '#EDF4FF',
      colors: ['#2563EB', '#F97316', '#0D9B78', '#8B5CF6', '#E34D84', '#22A35A', '#D49A13', '#0891B2', '#64748B'],
      heat: ['#C7D9F7', '#91B3F0', '#4B83E5', '#1B4FC5'],
      bgImage: 'none', overlay: 'none', overlaySize: 'auto', rowAlt: 'rgba(20,45,80,.035)', rowHover: 'rgba(37,99,235,.09)',
      chartSurface: '#F7FAFF', cardShadow: '0 4px 14px rgba(37,99,235,.09)', panelShadow: '0 5px 18px rgba(37,99,235,.10)',
      metricRadius: '14px', panelRadius: '14px', tableRadius: '10px', borderWidth: '1px', blur: '0px',
    },
  },
};

export function normalizeThemePreferences(preferences = {}) {
  const theme = THEMES.some((item) => item.id === preferences.theme) ? preferences.theme : DEFAULT_THEME;
  const mode = COLOR_MODES.some((item) => item.id === (preferences.mode ?? preferences.color_mode))
    ? (preferences.mode ?? preferences.color_mode)
    : DEFAULT_COLOR_MODE;
  return { theme, mode };
}

export function getThemePalette(preferences = {}) {
  const normalized = normalizeThemePreferences(preferences);
  return PALETTES[normalized.theme][normalized.mode];
}

function cssValue(value) {
  return String(value).replaceAll('\\', '\\\\').replaceAll(';', '');
}

export function buildThemeVariableCss(preferences = {}, selector = ':root') {
  const normalized = normalizeThemePreferences(preferences);
  const palette = getThemePalette(normalized);
  const values = {
    'color-scheme': normalized.mode,
    '--bg': palette.bg,
    '--glow-bg': 'transparent',
    '--panel': palette.panel,
    '--panel-bg': palette.panelBg,
    '--panel-bg-alt': palette.panelBgAlt || palette.panelBg,
    '--panel-bg-strong': palette.panelBgStrong || palette.panelBg,
    '--metric-bg-1': palette.metricBg1 || palette.panel,
    '--metric-bg-2': palette.metricBg2 || palette.panel,
    '--metric-bg-3': palette.metricBg3 || palette.panel,
    '--panel-soft': palette.panelSoft,
    '--line': palette.line,
    '--text': palette.text,
    '--text-soft': palette.textSoft,
    '--muted': palette.muted,
    '--accent': palette.accent,
    '--cyan': palette.cyan,
    '--green': palette.green,
    '--bar-a': palette.barA,
    '--bar-b': palette.barB,
    '--bar-glow': palette.barGlow,
    '--grid': palette.grid,
    '--axis': palette.axis,
    '--date-label': palette.dateLabel,
    '--total-line': palette.totalLine,
    '--point-fill': palette.pointFill,
    '--point-stroke': palette.pointStroke,
    '--halo': palette.halo,
    '--s1': palette.colors[0], '--s2': palette.colors[1], '--s3': palette.colors[2],
    '--s4': palette.colors[3], '--s5': palette.colors[4], '--s6': palette.colors[5],
    '--s7': palette.colors[6], '--s8': palette.colors[7], '--s9': palette.colors[8],
    '--lv1': palette.heat[0], '--lv2': palette.heat[1], '--lv3': palette.heat[2], '--lv4': palette.heat[3],
    '--card-shadow': palette.cardShadow,
    '--panel-shadow': palette.panelShadow,
    '--metric-radius': palette.metricRadius,
    '--panel-radius': palette.panelRadius,
    '--table-radius': palette.tableRadius,
    '--border-width': palette.borderWidth,
    '--panel-backdrop-filter': `blur(${palette.blur})`,
    '--card-strip-height': palette.cardStripHeight || '0px',
    '--card-strip-1': palette.cardStrip1 || 'transparent',
    '--card-strip-2': palette.cardStrip2 || palette.cardStrip1 || 'transparent',
    '--card-strip-3': palette.cardStrip3 || palette.cardStrip1 || 'transparent',
    '--card-strip-4': palette.cardStrip4 || palette.cardStrip1 || 'transparent',
    '--card-strip-5': palette.cardStrip5 || palette.cardStrip1 || 'transparent',
    '--purple': palette.purple || palette.colors[3],
    '--bg-image': palette.bgImage,
    '--bg-size': palette.bgSize || 'auto',
    '--overlay-pattern': palette.overlay,
    '--overlay-pattern-size': palette.overlaySize,
    '--row-alt': palette.rowAlt,
    '--row-hover': palette.rowHover,
    '--chart-surface': palette.chartSurface,
    '--total-value-color': palette.green,
    '--active-note-border': palette.activeNoteBorder || 'color-mix(in srgb,var(--green) 38%,transparent)',
    '--active-note-bg': palette.activeNoteBg || 'color-mix(in srgb,var(--green) 10%,transparent)',
    '--active-note-text': palette.activeNoteText || 'var(--green)',
    '--missing-color': palette.missingColor || palette.muted,
    '--percentage-color': palette.percentageColor || palette.cyan,
    '--sample-badge-border': palette.sampleBadgeBorder || 'var(--line)',
    '--sample-badge-bg': palette.sampleBadgeBg || 'var(--panel-soft)',
    '--sample-badge-text': palette.sampleBadgeText || 'var(--accent)',
    '--shadow-color': normalized.mode === 'dark' ? '#05080d' : '#0a0a0a',
  };
  return `${selector}{${Object.entries(values).map(([key, value]) => `${key}:${cssValue(value)}`).join(';')}}`;
}

export const THEME_COMMON_CSS = `
body{background-color:var(--bg);background-image:var(--bg-image,none);background-size:var(--bg-size,auto);background-attachment:fixed}
body::before{background-image:var(--overlay-pattern,none);background-size:var(--overlay-pattern-size,auto)}
.metric-main,.panel,.chart-block{position:relative;isolation:isolate;backdrop-filter:var(--panel-backdrop-filter,none);-webkit-backdrop-filter:var(--panel-backdrop-filter,none)}
.metric-main{background:var(--metric-bg-1,var(--panel));border-radius:var(--metric-radius,17px);box-shadow:var(--card-shadow);border-width:var(--border-width,1px)}
.metric-main:nth-child(2){background:var(--metric-bg-2,var(--panel))}
.metric-main:nth-child(3){background:var(--metric-bg-3,var(--panel))}
.panel{background:var(--panel-bg);border-radius:var(--panel-radius,19px);box-shadow:var(--panel-shadow);border-width:var(--border-width,1px)}
.panel:nth-child(2n){background:var(--panel-bg-alt,var(--panel-bg))}
.panel:nth-child(3n){background:var(--panel-bg-strong,var(--panel-bg))}
.charts-grid>.panel:nth-child(1){background:var(--panel-bg-alt,var(--panel-bg))}
.charts-grid>.panel:nth-child(2){background:var(--panel-bg-strong,var(--panel-bg))}
.trend-grid-layout>.panel:nth-child(1){background:var(--panel-bg-strong,var(--panel-bg))}
.trend-grid-layout>.panel:nth-child(2){background:var(--panel-bg-alt,var(--panel-bg))}
.subject-grid>.subject-panel:nth-child(odd){background:var(--panel-bg-alt,var(--panel-bg))}
.subject-grid>.subject-panel:nth-child(even){background:var(--panel-bg-strong,var(--panel-bg))}
.table-wrap{border-radius:var(--table-radius,12px);border-color:var(--line)}
.rank-table th{background:var(--panel-soft);color:var(--muted)}
.rank-table td{color:var(--text-soft)}
.rank-table tbody tr:nth-child(even){background:var(--row-alt)}
.rank-table tbody tr:hover{background:var(--row-hover)}
.chart-block{background:var(--chart-surface);border-color:var(--line);border-radius:var(--table-radius,12px)}
.metric-main::before,.panel::before,.chart-block::before{content:"";position:absolute;top:0;inset-inline:0;height:var(--card-strip-height,0px);background:var(--_card-strip,var(--card-strip-1,transparent));border-radius:inherit;pointer-events:none}
.metric-main:nth-child(2),.panel:nth-child(2n){--_card-strip:var(--card-strip-2,var(--card-strip-1,transparent))}
.metric-main:nth-child(3),.panel:nth-child(3n){--_card-strip:var(--card-strip-3,var(--card-strip-1,transparent))}
.charts-grid>.panel:nth-child(1),.trend-grid-layout>.panel:nth-child(2){--_card-strip:var(--card-strip-1,transparent)}
.charts-grid>.panel:nth-child(2),.trend-grid-layout>.panel:nth-child(1){--_card-strip:var(--card-strip-2,var(--card-strip-1,transparent))}
.subject-grid>.subject-panel:nth-child(odd){--_card-strip:var(--card-strip-3,var(--card-strip-1,transparent))}
.subject-grid>.subject-panel:nth-child(even){--_card-strip:var(--card-strip-4,var(--card-strip-1,transparent))}
.combined-grid,.chart-grid-line{stroke:var(--grid)}
.combined-axis-label,.chart-axis-label{fill:var(--axis)}
.combined-date{fill:var(--date-label)}
.combined-total-line{stroke:var(--total-line)}
.combined-total-point{fill:var(--total-line);stroke:var(--panel-bg)}
.rhythm-day{border-color:var(--line);background:var(--panel-soft)}
.rhythm-day.level-1,.rhythm-legend .level-1{background:var(--lv1)}
.rhythm-day.level-2,.rhythm-legend .level-2{background:var(--lv2)}
.rhythm-day.level-3,.rhythm-legend .level-3{background:var(--lv3)}
.rhythm-day.level-4,.rhythm-legend .level-4{background:var(--lv4)}
.active-note{border-color:var(--active-note-border);background:var(--active-note-bg);color:var(--active-note-text)}
.rank-table .date-cell{color:var(--muted)}
.rank-table .value-cell{color:var(--text)}
.rank-table .missing{color:var(--missing-color)}
`;

export function buildThemeCss(preferences = {}) {
  return `${buildThemeVariableCss(preferences)}${THEME_COMMON_CSS}`;
}

export function buildAllThemeVariantsCss() {
  const selectors = [];
  for (const theme of THEMES) {
    for (const mode of COLOR_MODES) {
      selectors.push(buildThemeVariableCss({ theme: theme.id, mode: mode.id }, `:root[data-theme="${theme.id}"][data-mode="${mode.id}"]`));
    }
  }
  return `${selectors.join('\n')}${THEME_COMMON_CSS}`;
}

export function getThemeLabel(themeId) {
  return THEMES.find((item) => item.id === themeId)?.label || THEMES[0].label;
}

export function getThemeMetaColor(preferences = {}) {
  return getThemePalette(preferences).bg;
}

export function getThemeSwatches(themeId, mode = 'light') {
  const p = getThemePalette({ theme: themeId, mode });
  return [p.bg, p.panel, p.accent, p.green];
}
