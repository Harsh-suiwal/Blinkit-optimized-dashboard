/**
 * Draws the small set of LaTeX used in the Cities pop ups as MathML, which every current browser shows as real maths, so
 * no maths library is needed. Knows: numbers, letters, + - = < > : , ( ), \text{} \frac{}{} \sqrt{} \left \right \begin{aligned},
 * _{} ^{} and the names in SYMBOLS. Anything else is shown as written.
 */
const SYMBOLS: Record<string, string> = {
  times: '\u00d7', max: 'max', le: '\u2264', ge: '\u2265', approx: '\u2248', ldots: '\u2026', rightarrow: '\u2192',
  lceil: '\u2308', rceil: '\u2309', sigma: '\u03c3', sum: '\u2211', ';': ' ', ' ': ' ',
};
const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const op = (s: string, attrs = '') => `<mo${attrs}>${escape(s)}</mo>`;

export function texToMathml(tex: string, block = false): string {
  let at = 0;
  const rest = () => tex.slice(at);
  const eat = (s: string) => { if (!rest().startsWith(s)) return false; at += s.length; return true; };

  /** {...} or one piece. */
  function group(): string {
    if (!eat('{')) return piece();
    const inside = row(() => eat('}'));
    return inside;
  }

  function raw(): string { // the text of \text{...}
    at += 1;
    const end = tex.indexOf('}', at);
    const text = tex.slice(at, end);
    at = end + 1;
    return text;
  }

  function command(name: string): string {
    switch (name) {
      case 'text': return `<mtext>${escape(raw()).replace(/ /g, '\u00a0')}</mtext>`;
      case 'frac': { const top = group(); return `<mfrac>${top}${group()}</mfrac>`; }
      case 'sqrt': return `<msqrt>${group()}</msqrt>`;
      case 'left': case 'right': return op(tex[at++], ' stretchy="true"');
      case 'max': return '<mi>max</mi>';
      case 'sigma': return '<mi>\u03c3</mi>';
      case ';': case ' ': return '<mspace width="0.3em"></mspace>';
      case 'lceil': case 'rceil': return op(SYMBOLS[name], ' stretchy="false"');
      default: return SYMBOLS[name] ? op(SYMBOLS[name]) : `<mtext>${escape(name)}</mtext>`;
    }
  }

  function aligned(): string {
    const lines: string[] = [];
    let cells: string[] = [];
    for (;;) {
      let stop = '';
      cells.push(row(() => {
        stop = eat('\\end{aligned}') ? 'end' : eat('\\\\') ? 'line' : eat('&') ? 'cell' : '';
        return !!stop;
      }));
      if (stop === 'cell') continue;
      lines.push(`<mtr>${cells.map((c) => `<mtd>${c}</mtd>`).join('')}</mtr>`);
      cells = [];
      if (stop !== 'line') return `<mtable displaystyle="true">${lines.join('')}</mtable>`;
    }
  }

  function piece(): string {
    if (rest()[0] === '{') return group();
    if (eat('\\begin{aligned}')) return aligned();
    if (tex[at] === '\\') {
      const name = /^\\([a-zA-Z]+|.)/.exec(rest())![1];
      at += name.length + 1;
      if (/[a-z]/.test(name)) while (tex[at] === ' ') at += 1;
      return command(name);
    }
    const number = /^\d[\d,]*(\.\d+)?/.exec(rest());
    if (number) { at += number[0].length; return `<mn>${number[0]}</mn>`; }
    const c = tex[at++];
    if (/[a-zA-Z]/.test(c)) return `<mi>${c}</mi>`;
    return op(c === '-' ? '\u2212' : c, c === '(' || c === ')' ? ' stretchy="false"' : '');
  }

  function row(done: () => boolean): string {
    let out = '';
    while (at < tex.length && !done()) {
      if (tex[at] === ' ') { at += 1; continue; }
      const start = at;
      let one = piece();
      const sub = eat('_') ? group() : '';
      const sup = eat('^') ? group() : '';
      if (tex.startsWith('\\sum', start)) one = `<munderover>${one}${sub}${sup || '<mrow></mrow>'}</munderover>`;
      else if (sub || sup) one = sub && sup ? `<msubsup>${one}${sub}${sup}</msubsup>` : sub ? `<msub>${one}${sub}</msub>` : `<msup>${one}${sup}</msup>`;
      out += one;
    }
    return `<mrow>${out}</mrow>`;
  }

  return `<math${block ? ' display="block"' : ''}>${row(() => false)}</math>`;
}
