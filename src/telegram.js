// Thin Telegram Bot API client built on fetch.
// Note: the bot token is part of the request URL, so error messages are built
// without the URL to make sure the token can never leak into logs.

const TG_BASE = 'https://api.telegram.org';
const TG_TIMEOUT_MS = 15000;

export class TelegramError extends Error {
  constructor(method, detail) {
    super(`Telegram API ${method} failed: ${detail}`);
    this.name = 'TelegramError';
  }
}

async function callTelegram(env, method, body, headers) {
  // Telegram Serverless injects a native Bot API client. Keep the fetch-based
  // branch for the retained Cloudflare Worker deployment and local tests.
  if (env.API) {
    const payload = typeof body === 'string' ? JSON.parse(body) : body;
    return env.API[method](payload);
  }

  let res;
  try {
    res = await fetch(`${TG_BASE}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(TG_TIMEOUT_MS),
    });
  } catch {
    throw new TelegramError(method, 'network error or timeout');
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new TelegramError(method, `unexpected non-JSON response (HTTP ${res.status})`);
  }
  if (!res.ok || !data.ok) {
    throw new TelegramError(method, data.description || `HTTP ${res.status}`);
  }
  return data.result;
}

// Send a compact HTML-formatted message.
export async function sendMessage(env, chatId, text, replyMarkup = undefined) {
  const payload = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  return callTelegram(
    env,
    'sendMessage',
    JSON.stringify(payload),
    { 'content-type': 'application/json' },
  );
}

// Send a structured Telegram Rich Message using Rich HTML.
export async function sendRichMessage(env, chatId, html) {
  return callTelegram(
    env,
    'sendRichMessage',
    JSON.stringify({
      chat_id: chatId,
      rich_message: { html, is_rtl: true },
    }),
    { 'content-type': 'application/json' },
  );
}

export async function answerCallbackQuery(env, callbackQueryId, text = undefined, showAlert = false) {
  const payload = { callback_query_id: callbackQueryId };
  if (text) payload.text = text;
  if (showAlert) payload.show_alert = true;
  return callTelegram(
    env,
    'answerCallbackQuery',
    JSON.stringify(payload),
    { 'content-type': 'application/json' },
  );
}

// Read a member's current tag before temporarily changing it for study status.
export async function getChatMember(env, chatId, userId) {
  return callTelegram(
    env,
    'getChatMember',
    JSON.stringify({ chat_id: chatId, user_id: userId }),
    { 'content-type': 'application/json' },
  );
}

// Set or clear a member tag. Passing an empty string removes the tag.
export async function setChatMemberTag(env, chatId, userId, tag = '') {
  return callTelegram(
    env,
    'setChatMemberTag',
    JSON.stringify({ chat_id: chatId, user_id: userId, tag }),
    { 'content-type': 'application/json' },
  );
}

// Upload a report or other file as a Telegram document.
// Replace a Rich Message with the same blocks plus an uploaded document block.
// Telegram supports multipart file uploads when editing regular chat messages;
// inline messages have a separate restriction in the Bot API.
export async function editRichMessageWithDocument(env, chatId, messageId, richMessage, content, filename) {
  if (env.API && env.InputFile) {
    const bytes = new TextEncoder().encode(String(content));
    return env.API.editMessageText({
      chat_id: chatId,
      message_id: messageId,
      rich_message: richMessage,
      report: new env.InputFile(bytes, filename, { type: 'text/html; charset=utf-8' }),
    });
  }

  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('message_id', String(messageId));
  form.append('rich_message', JSON.stringify(richMessage));
  form.append(
    'report',
    new Blob([content], { type: 'text/html; charset=utf-8' }),
    filename,
  );
  return callTelegram(env, 'editMessageText', form);
}

// Edit Rich Message content without uploading media (used by the safe fallback).
export async function editRichMessage(env, chatId, messageId, richMessage) {
  return callTelegram(
    env,
    'editMessageText',
    JSON.stringify({ chat_id: chatId, message_id: messageId, rich_message: richMessage }),
    { 'content-type': 'application/json' },
  );
}

// Remove an ordinary inline keyboard from a message.
export async function editMessageReplyMarkup(env, chatId, messageId, replyMarkup = { inline_keyboard: [] }) {
  return callTelegram(
    env,
    'editMessageReplyMarkup',
    JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      reply_markup: replyMarkup,
    }),
    { 'content-type': 'application/json' },
  );
}

// Upload a report or other file as a Telegram document.
export async function sendDocument(
  env,
  chatId,
  content,
  filename,
  caption,
  contentType = 'application/octet-stream',
  replyToMessageId = undefined,
) {
  if (env.API && env.InputFile) {
    const bytes = new TextEncoder().encode(String(content));
    const payload = {
      chat_id: chatId,
      document: new env.InputFile(bytes, filename, { type: contentType }),
    };
    if (caption) payload.caption = caption;
    if (replyToMessageId !== undefined && replyToMessageId !== null) {
      payload.reply_parameters = { message_id: replyToMessageId };
    }
    return env.API.sendDocument(payload);
  }

  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  if (replyToMessageId !== undefined && replyToMessageId !== null) {
    form.append('reply_parameters', JSON.stringify({ message_id: replyToMessageId }));
  }
  form.append('document', new Blob([content], { type: contentType }), filename);
  return callTelegram(env, 'sendDocument', form);
}
