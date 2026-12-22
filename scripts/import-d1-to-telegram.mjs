import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const inputDir = resolve(process.argv[2] || 'migration-data');
const dryRun = process.argv.includes('--dry-run');
const files = readdirSync(inputDir)
  .filter((name) => name.endsWith('.json') && name !== 'manifest.json')
  .sort((a, b) => a.localeCompare(b));
const manifestPath = join(inputDir, 'manifest.json');

if (!files.length || !existsSync(manifestPath)) {
  console.error(`No migration batches found in ${inputDir}. Run prepare-d1-import.py first.`);
  process.exit(1);
}

function runTask(taskName, payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  // The argument is base64 only, so the JSON5 wrapper contains no spaces or
  // shell metacharacters. This avoids quoting problems in Windows CMD.
  const inputArg = `"{encoded:'${encoded}'}"`;
  const command = `npx tgcloud run tasks/${taskName} ${inputArg}`;
  const result = spawnSync(command, {
    shell: true,
    stdio: 'inherit',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`tgcloud run tasks/${taskName} failed with exit code ${result.status}`);
}

console.log(`Found ${files.length} import batches in ${inputDir}`);
if (dryRun) {
  for (const file of files) console.log(file);
  console.log('Dry run only. No Telegram Serverless database changes were made.');
  process.exit(0);
}

for (let index = 0; index < files.length; index += 1) {
  const file = files[index];
  const payload = JSON.parse(readFileSync(join(inputDir, file), 'utf8'));
  process.stdout.write(`\n[${index + 1}/${files.length}] ${file} (${payload.rows.length} rows)\n`);
  runTask('importBatch', payload);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
console.log('\nRunning target-side verification...');
runTask('migrationVerify', manifest);
console.log('\nImport process finished. Confirm that verification returned ok: true and mismatches: [].');
