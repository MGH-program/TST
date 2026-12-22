import { handleUpdate } from '../lib/commands.js';
import { createRuntimeEnv } from '../lib/runtime.js';

export default async function (callbackQuery, ctx = {}) {
  return handleUpdate(createRuntimeEnv(), {
    update_id: ctx?.update?.update_id,
    callback_query: callbackQuery,
  });
}
