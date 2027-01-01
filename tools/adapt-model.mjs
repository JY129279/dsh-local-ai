// CLI: inspect a GGUF model and print the auto-derived DSH compatibility profile.
// Usage: node tools/adapt-model.mjs <model.gguf> [--mmproj]
import { readGgufMeta } from '../lib/gguf.js';
import { buildProfile } from '../lib/adapt.js';

const file = process.argv[2];
if (!file) { console.error('usage: node tools/adapt-model.mjs <model.gguf> [--mmproj]'); process.exit(2); }
const meta = await readGgufMeta(file);
const profile = buildProfile(meta, process.argv.includes('--mmproj'));
console.log(JSON.stringify({ file, meta, profile }, null, 2));
if (profile.warnings.length) {
  console.error('\n⚠ 不适配警告:');
  for (const w of profile.warnings) console.error(' - ' + w);
}
