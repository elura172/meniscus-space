import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(path.resolve(__dirname, '..', 'style.css'), 'utf8');

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '');
}

/**
 * Lightweight brace-aware CSS block parser that preserves @media nesting.
 */
function parseBlocks(source) {
  const clean = stripComments(source);
  const blocks = [];
  let i = 0;

  while (i < clean.length) {
    while (i < clean.length && /\s/.test(clean[i])) i++;
    if (i >= clean.length) break;

    const start = i;
    let braceIdx = -1;
    let semiIdx = -1;
    while (i < clean.length) {
      if (clean[i] === '{') {
        braceIdx = i;
        break;
      }
      if (clean[i] === ';') {
        semiIdx = i;
        break;
      }
      i++;
    }

    if (semiIdx !== -1) {
      i = semiIdx + 1;
      continue;
    }
    if (braceIdx === -1) break;

    const prelude = clean.slice(start, braceIdx).trim();
    let depth = 1;
    let j = braceIdx + 1;
    while (j < clean.length && depth > 0) {
      if (clean[j] === '{') depth++;
      else if (clean[j] === '}') depth--;
      j++;
    }
    const body = clean.slice(braceIdx + 1, j - 1);
    const isAtRule = prelude.startsWith('@');
    const isContainerAtRule = /^@(media|supports|layer|container|document)\b/i.test(prelude);

    blocks.push({
      prelude,
      body,
      isAtRule,
      children: isContainerAtRule ? parseBlocks(body) : []
    });
    i = j;
  }

  return blocks;
}

function collectStyleRules(blocks, mediaStack = []) {
  const rules = [];
  for (const block of blocks) {
    if (block.isAtRule) {
      const nextStack = /^@media\b/i.test(block.prelude)
        ? [...mediaStack, block.prelude]
        : mediaStack;
      if (block.children.length > 0) {
        rules.push(...collectStyleRules(block.children, nextStack));
      }
    } else {
      rules.push({
        selector: block.prelude,
        body: block.body,
        mediaStack
      });
    }
  }
  return rules;
}

function hasMotionTransform(declarations) {
  // Match `transform:` (not `text-transform:` or `transform-origin:` or `transform-box:`)
  const matches = declarations.matchAll(/(?:^|[;\s])transform\s*:\s*([^;]+)/gi);
  for (const match of matches) {
    const val = match[1].replace(/!important/i, '').trim().toLowerCase();
    if (val && val !== 'none') return val;
  }
  return null;
}

test('meniscus-landing: @media (prefers-reduced-motion: reduce) is cascade-last and universally constrains spatial transitions', () => {
  const topBlocks = parseBlocks(css);
  assert.ok(topBlocks.length > 0, 'Expected parsed top-level CSS blocks');

  const reducedBlocks = topBlocks.filter(
    b => b.isAtRule && /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(b.prelude)
  );
  assert.equal(reducedBlocks.length, 1, 'Expected exactly one @media (prefers-reduced-motion: reduce) block');

  const lastBlock = topBlocks[topBlocks.length - 1];
  assert.match(
    lastBlock.prelude,
    /^@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)$/i,
    'Reduced-motion block must be the final block in style.css so no later rule can override it'
  );

  // Universal rule inside reduced-motion block
  const universalRule = lastBlock.children.find(
    r => !r.isAtRule && /\*\s*,\s*\*::before\s*,\s*\*::after/.test(r.prelude)
  );
  assert.ok(universalRule, 'Expected universal *, *::before, *::after rule inside reduced-motion block');

  assert.match(universalRule.body, /animation-duration:\s*0\.01ms\s*!important/i);
  assert.match(universalRule.body, /animation-delay:\s*0ms\s*!important/i);
  assert.match(universalRule.body, /animation-iteration-count:\s*1\s*!important/i);
  assert.match(
    universalRule.body,
    /transition-property:\s*opacity,\s*color,\s*background-color,\s*border-color,\s*stroke,\s*stroke-dashoffset\s*!important/i
  );
  assert.match(universalRule.body, /transition-duration:\s*180ms\s*!important/i);
  assert.match(universalRule.body, /transition-delay:\s*0ms\s*!important/i);

  // Must preserve intentional 180ms non-vestibular fades (no 0.01ms transition-duration)
  assert.doesNotMatch(lastBlock.body, /transition-duration:\s*0\.01ms/i);

  // Must NOT apply transform: none globally to *
  assert.doesNotMatch(universalRule.body, /(?:^|[;\s])transform\s*:/i);
});

test('meniscus-landing: drawer entry offsets reset while static state-bearing transforms are preserved', () => {
  const topBlocks = parseBlocks(css);
  const reducedBlock = topBlocks[topBlocks.length - 1];
  const transformResetRules = reducedBlock.children.filter(
    r => !r.isAtRule && /(?:^|[;\s])transform\s*:\s*none\s*!important/i.test(r.body)
  );
  const resetSelectors = transformResetRules
    .flatMap(r => r.prelude.split(',').map(s => s.trim()));

  // Drawer entry offset selectors must be reset under reduced motion
  for (const required of ['.specimen-body', '.drawer-stack', '.brief-form', '.booking-flow']) {
    assert.ok(
      resetSelectors.includes(required),
      `Expected ${required} to reset transform: none !important under reduced motion`
    );
  }

  // Static state-bearing transforms must NOT be forced to transform: none
  for (const preserved of ['.rail-indicator', '.booking-progress-fill', '.ledger-toggle-icon', '.swiss-wave-bar']) {
    assert.equal(
      resetSelectors.some(sel => sel.includes(preserved)),
      false,
      `Static state indicator ${preserved} must not be reset to transform: none`
    );
  }
});

test('meniscus-landing: zero unguarded :active or :hover transform rules exist outside prefers-reduced-motion: no-preference', () => {
  const topBlocks = parseBlocks(css);
  const allRules = collectStyleRules(topBlocks);
  const violations = [];

  for (const rule of allRules) {
    const selectors = rule.selector.split(',').map(s => s.trim());
    const hasInteractivePseudo = selectors.some(s => /:(active|hover)\b/.test(s));
    if (!hasInteractivePseudo) continue;

    const transformValue = hasMotionTransform(rule.body);
    if (!transformValue) continue;

    const guardedByNoPreference = rule.mediaStack.some(m =>
      /prefers-reduced-motion\s*:\s*no-preference/i.test(m)
    );
    if (!guardedByNoPreference) {
      violations.push(`${rule.selector} { transform: ${transformValue} }`);
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found unguarded :active/:hover transform rules:\n${violations.join('\n')}`
  );
});
