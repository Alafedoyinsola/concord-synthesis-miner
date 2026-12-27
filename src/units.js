// A figure means something else entirely in the wrong unit, and a language model likes to supply one the
// study never gives ("MD = -15.84" became "15.84 days"): such a unit is taken out again.
const LAB = 'mmol\\/l|[µμ]mol\\/l|mg\\/dl|g\\/dl|ng\\/ml|pg\\/ml|mg\\/l|iu\\/l';
const TIME = { hour: /\b(?:hours?|hrs?|h)\b/i, day: /\b(?:days?|d)\b/i, week: /\b(?:weeks?|wks?)\b/i, month: /\b(?:months?|mos?)\b/i, year: /\b(?:years?|yrs?|y|aged?|ages)\b/i };
const flat = (u) => u.toLowerCase().replace(/μ/g, 'µ').replace(/[\s\u2009\u202f]/g, '').replace(/([a-zµ]+)[·.]?l(?:-1|−1|⁻¹)/g, '$1/l');
const minus = (x) => x.replace(/[−–‑]/g, '-').replace(/(\d)·(\d)/g, '$1.$2');

/** The answer without a unit that the cited source does not give in the sentence stating that figure.
 *  `ev` holds { title, text }; `citedIn(sentence)` gives the ones a sentence cites. */
export function ownUnits(answer, ev, citedIn = (s) => [...s.matchAll(/\[(\d+)\]/g)].map((m) => ev[m[1] - 1])) {
  return answer.split(/(?<=\]\.?)(\s+)(?=[A-Z])/).map((s) => {
    const cited = citedIn(s).filter(Boolean);
    const said = (cited.length ? cited : ev).flatMap((e) => minus(`${e.title}. ${e.text}`).split(/(?<=[a-z\d)\]%][.!?;])\s+(?=[A-Z])/));
    const stating = (n) => said.filter((x) => new RegExp(`(?<![\\d.])${n.replace('.', '\\.')}(?!\\.?\\d)`).test(x));
    return s.replace(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*(${LAB})(?![\\p{L}\\d])`, 'giu'), (all, n, u) => {
      const at = stating(n);
      // a figure worked out or rounded by the model is in no sentence: the unit must at least be used somewhere
      return (at.length ? at : said).some((x) => flat(x).includes(flat(u))) ? all : `${n} (unit not stated)`;
    // whole numbers are left alone: "aged 65" and "for 12 weeks" are told in too many ways
    }).replace(/(\d+\.\d+)[\s-]*(hour|day|week|month|year)s?\b/gi, (all, n, u) => {
      const at = stating(n);
      return !at.length || at.some((x) => TIME[u.toLowerCase()].test(x)) ? all : `${n} (unit not stated)`;
    });
  }).join('');
}
