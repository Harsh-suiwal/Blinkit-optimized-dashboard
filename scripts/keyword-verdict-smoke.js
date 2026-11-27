// Offline test for the keyword verdicts (no database, no .env). Usage: node scripts/keyword-verdict-smoke.js
const assert = require('assert');
const { KEYWORD_RULES, classifyKeyword, publicRules, xText, assertRules } = require('../parser/keywordVerdict');

const kw = (adSpend, qtySold, roas) => ({ adSpend, qtySold, roas });
const verdict = (totals, rules) => classifyKeyword(totals, rules).verdict;

// The defaults: the benchmark is 2.7x, in one place.
assert.deepStrictEqual({ ...KEYWORD_RULES }, { TARGET_ROAS: 2.7, STOP_ROAS: 1.0, MIN_SPEND: 100, MIN_SALES: 2 });
assert.deepStrictEqual(publicRules(), { targetRoas: 2.7, stopRoas: 1, minSpend: 100, minSales: 2 });
assert.ok(Object.isFrozen(KEYWORD_RULES), 'the rules are read-only at run time; change the numbers in the file');

// Boundaries: 2.7x exactly is good, 1.0x exactly is not yet bad, Rs 100 exactly is already judged.
assert.strictEqual(verdict(kw(1000, 10, 2.7)), 'good');
assert.strictEqual(verdict(kw(1000, 10, 2.69)), 'tweak');
assert.strictEqual(verdict(kw(1000, 10, 1.0)), 'tweak');
assert.strictEqual(verdict(kw(1000, 10, 0.99)), 'bad');
assert.strictEqual(verdict(kw(99.99, 3, 5)), 'early');                       // great ROAS but too little spend to trust
assert.strictEqual(verdict(kw(100, 3, 5)), 'good');
assert.strictEqual(verdict(kw(100, 0, 0)), 'bad');                           // spent the minimum, sold nothing
assert.strictEqual(verdict(kw(99, 0, 0)), 'early');                          // not enough spend to say it failed
assert.strictEqual(verdict(kw(0, 0, null)), 'early');                        // no spend at all, no ROAS

// One or two sales is not proof: a high ROAS on a single sale is "promising", not good.
const promising = classifyKeyword(kw(200, 1, 3.5));
assert.deepStrictEqual([promising.verdict, promising.decision, promising.tone], ['tweak', 'Promising', 'amber']);
assert.strictEqual(verdict(kw(200, 2, 3.5)), 'good');

// Tones and wording
assert.deepStrictEqual(['good', 'tweak', 'bad', 'early'].map((v) => ({ good: 'green', tweak: 'amber', bad: 'red', early: 'grey' }[v])),
  [classifyKeyword(kw(500, 5, 3)), classifyKeyword(kw(500, 5, 2)), classifyKeyword(kw(500, 5, 0.5)), classifyKeyword(kw(50, 1, 4))].map((r) => r.tone));
assert.strictEqual(classifyKeyword(kw(500, 5, 3)).signal, '5 sold at 3x ROAS, target 2.7x');
assert.strictEqual(classifyKeyword(kw(500, 0, 0)).signal, '₹500 spent, no sales');
assert.strictEqual(classifyKeyword(kw(500, 4, 0.4)).signal, '4 sold at 0.4x ROAS, below 1.0x');

// Changing the benchmark is one number: the same keyword flips when TARGET_ROAS goes from 2.7 to 3.0.
const rules30 = { ...KEYWORD_RULES, TARGET_ROAS: 3.0 };
const borderline = kw(1000, 6, 2.8);
assert.strictEqual(verdict(borderline), 'good');
assert.strictEqual(verdict(borderline, rules30), 'tweak');
assert.strictEqual(classifyKeyword(borderline, rules30).signal, '6 sold at 2.8x ROAS, target 3.0x');
assert.strictEqual(verdict(kw(1000, 6, 3.0), rules30), 'good');

// Rules that cannot work together are refused with a clear message.
assert.throws(() => assertRules({ ...KEYWORD_RULES, STOP_ROAS: 3.0 }), /STOP_ROAS .* must be below TARGET_ROAS/);
assert.throws(() => classifyKeyword(kw(500, 5, 3), { ...KEYWORD_RULES, TARGET_ROAS: 0.5 }), /must be below TARGET_ROAS/);
assert.throws(() => assertRules({ ...KEYWORD_RULES, MIN_SPEND: -1 }), /0 or more/);
assert.throws(() => assertRules({ ...KEYWORD_RULES, MIN_SALES: 'two' }), /0 or more/);

// Number text
assert.deepStrictEqual([xText(2.7), xText(3), xText(2.75), xText(1)], ['2.7x', '3.0x', '2.75x', '1.0x']);

console.log('keyword verdict smoke test passed');
