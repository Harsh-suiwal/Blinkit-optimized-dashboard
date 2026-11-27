// Keyword verdicts for the Reports page: which keywords are good, which need a tweak, which should stop.
//
// >>> THE ONLY PLACE TO CHANGE THE BENCHMARK: edit the numbers in KEYWORD_RULES below (for example TARGET_ROAS 2.7 -> 3.0). <<<
// The report builder (parser/brandReport.js), the slides and the Definitions text all read these values through the report
// data (`keywords.rules`); nothing else hard-codes them.
//
// ASSUMPTIONS (not from the playbook, change here only): STOP_ROAS, MIN_SPEND, MIN_SALES. TARGET_ROAS is the team's benchmark.
// The export has no click counts, so the playbook's "decide nothing before about 10 clicks" rule cannot be applied directly;
// MIN_SPEND stands in for it (Playbook Part 6 puts a Blinkit click at about Rs 3-10, so Rs 100 is roughly 10-30 clicks).
//
// ROAS here is the total ROAS the dashboard shows everywhere: (direct + indirect sales) / ad spend.
const KEYWORD_RULES = Object.freeze({
  TARGET_ROAS: 2.7,   // at or above this (with enough sales) = a good keyword
  STOP_ROAS: 1.0,     // below this, once the keyword has spent MIN_SPEND = stop (it returns less than it costs)
  MIN_SPEND: 100,     // Rs a keyword must spend before it is judged; below it the verdict is "too early"
  MIN_SALES: 2,       // units needed before a keyword can count as good (one sale is a signal, not proof)
});

/** 2.7 -> "2.7x", 3 -> "3.0x", 2.75 -> "2.75x". */
const xText = (n) => `${Math.round(n * 10) / 10 === n ? n.toFixed(1) : n.toFixed(2)}x`;

/** Throws a clear message when the numbers cannot work together (checked once at load for the defaults). */
function assertRules(rules) {
  const { TARGET_ROAS: target, STOP_ROAS: stop, MIN_SPEND: minSpend, MIN_SALES: minSales } = rules;
  const ok = [target, stop, minSpend, minSales].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  if (!ok) throw new Error('KEYWORD_RULES (parser/keywordVerdict.js): every value must be a number of 0 or more.');
  if (!(stop < target)) throw new Error(`KEYWORD_RULES (parser/keywordVerdict.js): STOP_ROAS (${stop}) must be below TARGET_ROAS (${target}).`);
  return rules;
}
assertRules(KEYWORD_RULES);

/** The rules as the report carries them to the browser. */
function publicRules(rules = KEYWORD_RULES) {
  return { targetRoas: rules.TARGET_ROAS, stopRoas: rules.STOP_ROAS, minSpend: rules.MIN_SPEND, minSales: rules.MIN_SALES };
}

/**
 * Decides one keyword from its summed figures ({ adSpend, qtySold, roas } as finalizeTotals returns them).
 * Returns { verdict: 'good' | 'tweak' | 'bad' | 'early', tone, decision, action, signal }.
 *
 *   spend below MIN_SPEND                       -> early  (not enough spend to judge, whatever the ROAS)
 *   no sales, or ROAS below STOP_ROAS           -> bad    (pause or add as a negative keyword)
 *   ROAS at or above TARGET_ROAS, sales >= MIN  -> good   (move to exact match, raise the bid step by step)
 *   ROAS at or above TARGET_ROAS, fewer sales   -> tweak  ("promising": hold the bid until there are more sales)
 *   anything in between                         -> tweak  (lower the bid, check match type and position)
 */
function classifyKeyword(totals, rules = KEYWORD_RULES) {
  assertRules(rules);
  const spend = totals.adSpend || 0;
  const units = totals.qtySold || 0;
  const roas = totals.roas === null || totals.roas === undefined ? null : totals.roas;
  const target = xText(rules.TARGET_ROAS);
  const stop = xText(rules.STOP_ROAS);
  const spent = `₹${Math.round(spend)}`;

  if (!(spend > 0) || spend < rules.MIN_SPEND) {
    return {
      verdict: 'early', tone: 'grey', decision: 'Too early',
      signal: `${spent} spent, below the ₹${rules.MIN_SPEND} needed to judge`,
      action: `Keep running; judge once it has spent ₹${rules.MIN_SPEND}`,
    };
  }
  if (units === 0) {
    return {
      verdict: 'bad', tone: 'red', decision: 'Stop',
      signal: `${spent} spent, no sales`,
      action: 'Pause, or add as a negative keyword; check relevance and stock first',
    };
  }
  if (roas !== null && roas < rules.STOP_ROAS) {
    return {
      verdict: 'bad', tone: 'red', decision: 'Stop',
      signal: `${units} sold at ${roas}x ROAS, below ${stop}`,
      action: 'Pause, or add as a negative keyword',
    };
  }
  if (roas !== null && roas >= rules.TARGET_ROAS) {
    if (units >= rules.MIN_SALES) {
      return {
        verdict: 'good', tone: 'green', decision: 'Good',
        signal: `${units} sold at ${roas}x ROAS, target ${target}`,
        action: 'Move to exact match; raise the bid step by step',
      };
    }
    return {
      verdict: 'tweak', tone: 'amber', decision: 'Promising',
      signal: `${units} sold at ${roas}x ROAS, but fewer than ${rules.MIN_SALES} sales`,
      action: 'Hold the bid; scale only after more sales',
    };
  }
  return {
    verdict: 'tweak', tone: 'amber', decision: 'Tweak',
    signal: `${units} sold at ${roas === null ? 'n/a' : roas + 'x'} ROAS, target ${target}`,
    action: 'Lower the bid; check match type and position',
  };
}

module.exports = { KEYWORD_RULES, classifyKeyword, publicRules, xText, assertRules };
