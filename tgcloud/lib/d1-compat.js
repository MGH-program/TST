// Small D1-compatible adapter over Telegram Serverless' SQLite SDK.
// It intentionally supports only the D1 surface used by this project.

function splitSqlPlaceholders(source) {
  const parts = [];
  let start = 0;
  let state = 'normal';

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === 'single') {
      if (ch === "'" && next === "'") { i += 1; continue; }
      if (ch === "'") state = 'normal';
      continue;
    }
    if (state === 'double') {
      if (ch === '"' && next === '"') { i += 1; continue; }
      if (ch === '"') state = 'normal';
      continue;
    }
    if (state === 'backtick') {
      if (ch === '`') state = 'normal';
      continue;
    }
    if (state === 'bracket') {
      if (ch === ']') state = 'normal';
      continue;
    }
    if (state === 'line-comment') {
      if (ch === '\n') state = 'normal';
      continue;
    }
    if (state === 'block-comment') {
      if (ch === '*' && next === '/') { i += 1; state = 'normal'; }
      continue;
    }

    if (ch === "'") state = 'single';
    else if (ch === '"') state = 'double';
    else if (ch === '`') state = 'backtick';
    else if (ch === '[') state = 'bracket';
    else if (ch === '-' && next === '-') { i += 1; state = 'line-comment'; }
    else if (ch === '/' && next === '*') { i += 1; state = 'block-comment'; }
    else if (ch === '?') {
      parts.push(source.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(source.slice(start));
  return parts;
}

function toSqlFragment(query, values, sqlTag) {
  const parts = splitSqlPlaceholders(query);
  if (parts.length - 1 !== values.length) {
    throw new Error(`SQL binding mismatch: expected ${parts.length - 1}, received ${values.length}`);
  }
  const template = [...parts];
  template.raw = [...parts];
  return sqlTag(template, ...values.map((value) => value === undefined ? null : value));
}

function toNamedStatement(query, values) {
  const parts = splitSqlPlaceholders(query);
  if (parts.length - 1 !== values.length) {
    throw new Error(`SQL binding mismatch: expected ${parts.length - 1}, received ${values.length}`);
  }
  const bindings = {};
  let statement = parts[0];
  for (let i = 0; i < values.length; i += 1) {
    const key = `:p${i}`;
    statement += key + parts[i + 1];
    bindings[key] = values[i] === undefined ? null : values[i];
  }
  return { statement, bindings };
}

export function createD1Compat(sdkDb, sqlTag) {
  return {
    prepare(query) {
      let values = [];
      const prepared = {
        bind(...args) {
          values = args;
          return prepared;
        },
        async first() {
          return sdkDb.get(toSqlFragment(query, values, sqlTag));
        },
        async all() {
          return { results: await sdkDb.all(toSqlFragment(query, values, sqlTag)) };
        },
        async run() {
          const { statement, bindings } = toNamedStatement(query, values);
          const result = await sdkDb.run(statement, bindings);
          return {
            meta: {
              changes: Number(result.rowsAffected || 0),
              last_row_id: Number(result.lastInsertRowid || 0),
            },
          };
        },
      };
      return prepared;
    },
  };
}
