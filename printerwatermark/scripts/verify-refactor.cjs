// So sánh ảnh trước/sau refactor trên cùng fixture, không đọc dữ liệu Chrome thật.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cwd = path.resolve(__dirname, '..');
const output = path.resolve(cwd, '../output/refactor-baseline');
fs.mkdirSync(output, { recursive: true });
const record = process.argv.includes('--record');
for (const [name, args] of [['single', []], ['multi', ['--multi', '--legacy-qty', '--legacy-size']], ['message', ['--message']]]) {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'verify-compact-layout.cjs'), ...args], { cwd, encoding: 'utf8' });
  if (result.status !== 0) throw Error(result.stderr || result.stdout || `Verification failed: ${name}`);
  const image = fs.readFileSync(path.resolve(cwd, '../output/compact-layout/compact-preview.png'));
  const baseline = path.join(output, name + '.png');
  if (record) fs.writeFileSync(baseline, image);
  else if (!fs.readFileSync(baseline).equals(image)) throw Error(`Visual regression: ${name}`);
  console.log(`${record ? 'RECORDED' : 'IDENTICAL'} ${name}: ${crypto.createHash('sha256').update(image).digest('hex')}`);
}
