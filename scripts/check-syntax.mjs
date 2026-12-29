import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.cloudflare',
  '.wrangler',
  '.local',
  'archive',
  'qa'
]);

const root = process.cwd();
const files = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      walk(fullPath);
    } else if (stat.isFile()) {
      const ext = extname(entry);
      if (ext === '.js' || ext === '.mjs') {
        files.push(fullPath);
      }
    }
  }
}

walk(root);
files.sort();

if (files.length === 0) {
  console.error(`No .js or .mjs files found under ${root}`);
  process.exit(1);
}

for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

console.log(
  `Syntax check passed (${files.length} files in ${relative(join(root, '..'), root) || '.'})`
);
