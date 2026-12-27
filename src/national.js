// "Synthesize the male and female demographic records for Sao Tome and Principe over 2000 to 2020, with a
// computed difference-of-differences": asks for national statistics, not for studies. The figures are read
// from the World Bank, and every difference is calculated here, never by a model.
import { cached, clip, getJson } from './http.js';

const API = 'https://api.worldbank.org/v2';
const plain = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").replace(/&/g, 'and').toLowerCase();

// [what is asked, name, unit, series: all, m/f by sex, u/r by place]
const SERIES = [
  { ask: /\b(?:adult mortality|mortality(?: rate)?,? adult)\b/, name: 'adult mortality', unit: 'deaths per 1,000 adults', m: 'SP.DYN.AMRT.MA', f: 'SP.DYN.AMRT.FE' },
  { ask: /\binfant (?:mortality|deaths?)\b/, name: 'infant mortality', unit: 'deaths per 1,000 live births', all: 'SP.DYN.IMRT.IN', m: 'SP.DYN.IMRT.MA.IN', f: 'SP.DYN.IMRT.FE.IN' },
  { ask: /\b(?:under-?\s?(?:5|five)s?|child) (?:mortality|deaths?)\b/, name: 'under-5 mortality', unit: 'deaths per 1,000 live births', all: 'SH.DYN.MORT', m: 'SH.DYN.MORT.MA', f: 'SH.DYN.MORT.FE' },
  { ask: /\bmaternal (?:mortality|deaths?)\b/, name: 'maternal mortality ratio', unit: 'deaths per 100,000 live births', all: 'SH.STA.MMRT' },
  { ask: /\bsurviv\w* to (?:age )?65\b/, name: 'survival to age 65', unit: '% of cohort', m: 'SP.DYN.TO65.MA.ZS', f: 'SP.DYN.TO65.FE.ZS' },
  { ask: /\b(?:life expectanc(?:y|ies)|longevity|life ?spans?|expected (?:life|years of life)|years of life expected)\b/, name: 'life expectancy at birth', unit: 'years', all: 'SP.DYN.LE00.IN', m: 'SP.DYN.LE00.MA.IN', f: 'SP.DYN.LE00.FE.IN' },
  { ask: /\b(?:labou?r(?:[- ]force)?|workforce) participation\b/, name: 'labour force participation (ages 15+, ILO modelled)', unit: '%', all: 'SL.TLF.CACT.ZS', m: 'SL.TLF.CACT.MA.ZS', f: 'SL.TLF.CACT.FE.ZS' },
  { ask: /\byouth unemployment\b/, name: 'youth unemployment (ages 15-24, ILO modelled)', unit: '%', all: 'SL.UEM.1524.ZS', m: 'SL.UEM.1524.MA.ZS', f: 'SL.UEM.1524.FE.ZS' },
  { ask: /\bvulnerable employment\b/, name: 'vulnerable employment (ILO modelled)', unit: '% of employment', all: 'SL.EMP.VULN.ZS', m: 'SL.EMP.VULN.MA.ZS', f: 'SL.EMP.VULN.FE.ZS' },
  { ask: /\bsuicides?\b/, name: 'suicide rate', unit: 'per 100,000 people', all: 'SH.STA.SUIC.P5', m: 'SH.STA.SUIC.MA.P5', f: 'SH.STA.SUIC.FE.P5' },
  { ask: /\b(?:smok\w+|tobacco)\b/, name: 'tobacco use', unit: '% of adults', all: 'SH.PRV.SMOK', m: 'SH.PRV.SMOK.MA', f: 'SH.PRV.SMOK.FE' },
  { ask: /\bprimary (?:school )?completion\b/, name: 'primary completion rate', unit: '%', all: 'SE.PRM.CMPT.ZS', m: 'SE.PRM.CMPT.MA.ZS', f: 'SE.PRM.CMPT.FE.ZS' },
  { ask: /\bopen defecation\b/, name: 'open defecation', unit: '% of population', all: 'SH.STA.ODFC.ZS', u: 'SH.STA.ODFC.UR.ZS', r: 'SH.STA.ODFC.RU.ZS' },
  { ask: /(?<!youth )\bunemployment\b/, name: 'unemployment (ILO modelled)', unit: '%', all: 'SL.UEM.TOTL.ZS', m: 'SL.UEM.TOTL.MA.ZS', f: 'SL.UEM.TOTL.FE.ZS' },
  { ask: /\bliteracy\b/, name: 'adult literacy', unit: '%', all: 'SE.ADT.LITR.ZS', m: 'SE.ADT.LITR.MA.ZS', f: 'SE.ADT.LITR.FE.ZS' },
  { ask: /\bprimary (?:school )?enrol\w*/, name: 'gross primary enrolment', unit: '%', all: 'SE.PRM.ENRR', m: 'SE.PRM.ENRR.MA', f: 'SE.PRM.ENRR.FE' },
  { ask: /\bsecondary (?:school )?enrol\w*/, name: 'gross secondary enrolment', unit: '%', all: 'SE.SEC.ENRR', m: 'SE.SEC.ENRR.MA', f: 'SE.SEC.ENRR.FE' },
  { ask: /\belectricity\b|\belectrification\b/, name: 'access to electricity', unit: '% of population', all: 'EG.ELC.ACCS.ZS', u: 'EG.ELC.ACCS.UR.ZS', r: 'EG.ELC.ACCS.RU.ZS' },
  { ask: /\b(?:drinking[- ]water|basic water)\b/, name: 'use of at least basic drinking water', unit: '% of population', all: 'SH.H2O.BASW.ZS', u: 'SH.H2O.BASW.UR.ZS', r: 'SH.H2O.BASW.RU.ZS' },
  { ask: /\bsanitation\b/, name: 'use of at least basic sanitation', unit: '% of population', all: 'SH.STA.BASS.ZS', u: 'SH.STA.BASS.UR.ZS', r: 'SH.STA.BASS.RU.ZS' },
  { ask: /\b(?<!adolescent )fertility\b/, name: 'total fertility rate', unit: 'births per woman', all: 'SP.DYN.TFRT.IN' },
  { ask: /\bbirth rates?\b/, name: 'crude birth rate', unit: 'per 1,000 people', all: 'SP.DYN.CBRT.IN' },
  { ask: /(?<!infant |child )\bdeath rates?\b/, name: 'crude death rate', unit: 'per 1,000 people', all: 'SP.DYN.CDRT.IN' },
  { ask: /\bgdp per (?:capita|person)\b/, name: 'GDP per capita', unit: 'current US$', all: 'NY.GDP.PCAP.CD' },
  { ask: /\bhealth (?:expenditure|spending)\b/, name: 'health expenditure', unit: '% of GDP', all: 'SH.XPD.CHEX.GD.ZS' },
  { ask: /\binternet\b/, name: 'internet use', unit: '% of population', all: 'IT.NET.USER.ZS' },
  { ask: /\bundernourish\w*/, name: 'undernourishment', unit: '% of population', all: 'SN.ITK.DEFC.ZS' },
  { ask: /\bpopulations?\b(?! (?:growth|density|health))/, name: 'population', unit: 'people', all: 'SP.POP.TOTL', m: 'SP.POP.TOTL.MA.IN', f: 'SP.POP.TOTL.FE.IN', u: 'SP.URB.TOTL', r: 'SP.RUR.TOTL' },
];
const named = (n) => SERIES.find((s) => s.name === n);
const DEMOGRAPHIC = /\bdemograph\w*/;
// questions about what studies found stay with the studies
const STUDIES = /\b(?:stud(?:y|ies)|research(?:ers)?|literature|evidence|papers?|publications?|trials?|reviews?|meta-?analys\w*|scholars?|articles?)\b/;
const COMPUTE = /\bdifferences?[- ](?:of|in)[- ](?:the )?differences?\b|\bdiff[- ]in[- ]diff\b|\b(?:records?|data|figures|statistics|input values|indicators?|values|numbers|series|observations?|estimates?|gaps?|table)\b|\bcomput\w+|\bcalculat\w+/;
const CAUSAL = /\b(?:effects?|impacts?|causes?|caused|drivers?|due to|because|policy|policies|reform|intervention|why)\b/;

const OFFICIAL = /\bworld bank\b|\bwdi\b|\bworld development indicators\b/;
const RELEASE = /\b(?:release|released|version|vintage|edition|update|updated|accessed|retrieved|published|as of|extract(?:ed)?)\b[^.;?]{0,24}?\b(?:19|20)\d\d(?:-\d\d-\d\d)?\b|\b(?:\d{1,2} )?(?:january|february|march|april|may|june|july|august|september|october|november|december) (?:\d{1,2},? )?(?:19|20)\d\d (?:[a-z']+ ){0,5}?(?:release|version|vintage|edition|update)\b|\b(?:19|20)\d\d (?:(?:world|bank|wdi|development|indicators|data|database|official) ){0,5}(?:release|version|vintage|edition|update)\b/g;

/** What a question asks of national statistics: the years, the split and the series; null when it asks something else. */
export function readNational(question) {
  const official = OFFICIAL.test(plain(question));
  // the day a release came out is not a year asked about, and "our research table" asks for no research
  const q = plain(question).replace(RELEASE, ' ').replace(/\b(?:19|20)\d\d-\d\d-\d\d\b/g, ' ').replace(/\b(?:our|my|the|a|this|your)\s+(?:research|study|literature|paper|review|article)\s+(?:table|note|brief|file|sheet|report|team|project|memo|appendix)\b/g, ' ');
  if ((!official && STUDIES.test(q)) || CAUSAL.test(q) || !COMPUTE.test(q)) return null;
  let years = [...new Set((q.match(/\b(?:19[6-9]\d|20[0-4]\d)\b/g) ?? []).map(Number))].sort((a, b) => a - b);
  // no figure exists yet for this year or later: beside two others, such a year dates something else
  const past = years.filter((y) => y < new Date().getFullYear());
  if (past.length >= 2) years = past;
  if (years.length < 2) return null;
  const at = (re) => { const i = q.search(re); return i < 0 ? null : i; };
  const m = at(/\b(?:males?|men|boys)\b/), f = at(/\b(?:females?|women|girls)\b/), u = at(/\burban\b/), r = at(/\brural\b/);
  let split = null;
  if (m !== null && f !== null) split = m < f ? ['m', 'f'] : ['f', 'm'];
  else if (/\b(?:sex|gender)(?:es|s)?\b/.test(q)) split = ['m', 'f'];
  else if (u !== null && r !== null) split = u < r ? ['u', 'r'] : ['r', 'u'];
  else if ([m, f, u, r].some((x) => x !== null)) return null; // one group alone has nothing to be set against
  let series = SERIES.filter((s) => s.ask.test(q));
  if (!series.length && DEMOGRAPHIC.test(q)) series = [named('population'), named('life expectancy at birth'), split?.includes('m') ? named('adult mortality') : named('total fertility rate')];
  series = series.filter((s) => (split ? s[split[0]] && s[split[1]] : s.all)).slice(0, 4);
  return series.length ? { from: years[0], to: years.at(-1), split, series } : null;
}

const ALIAS = { 'south korea': 'KOR', 'north korea': 'PRK', 'ivory coast': 'CIV', "cote d'ivoire": 'CIV', 'democratic republic of the congo': 'COD', 'dr congo': 'COD', 'republic of the congo': 'COG', turkey: 'TUR', turkiye: 'TUR', 'cape verde': 'CPV', swaziland: 'SWZ', 'czech republic': 'CZE', slovakia: 'SVK', kyrgyzstan: 'KGZ', laos: 'LAO', vietnam: 'VNM', russia: 'RUS', usa: 'USA', 'united states of america': 'USA', uk: 'GBR', britain: 'GBR', burma: 'MMR', 'timor-leste': 'TLS', 'east timor': 'TLS', palestine: 'PSE', macedonia: 'MKD', 'saint lucia': 'LCA', 'saint kitts and nevis': 'KNA', 'saint vincent and the grenadines': 'VCT', 'puerto rico': 'PRI', 'hong kong': 'HKG', macao: 'MAC' };
const countries = () => cached('wb|countries', 7 * 24 * 3600_000, async () => {
  const rows = (await getJson('World Bank', `${API}/country?format=json&per_page=400`, { timeoutMs: 12000 }))?.[1] ?? [];
  const real = rows.filter((c) => c.region?.value !== 'Aggregates');
  const label = new Map(real.map((c) => [c.id, c.name]));
  const names = real.flatMap((c) => [plain(c.name), plain(c.name).replace(/,.*$/, '')].map((n) => [n, c.id])).filter(([n]) => !['korea', 'congo'].includes(n));
  return { label, names: [...names, ...Object.entries(ALIAS)].sort((a, b) => b[0].length - a[0].length) };
});

/** The countries a question names, in its own order. */
export function placesIn(question, { names, label }) {
  let q = ` ${plain(question)} `;
  const found = [];
  for (const [name, id] of names) {
    const i = q.search(new RegExp(`(?<![\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`));
    if (i < 0) continue;
    q = q.slice(0, i) + '#'.repeat(name.length) + q.slice(i + name.length);
    if (!found.some((x) => x.id === id)) found.push({ id, i, name: label.get(id) ?? name });
  }
  return found.sort((a, b) => a.i - b.i);
}

const fmt = (v, places = 3) => { const r = Number(v.toFixed(Math.abs(v) >= 1000 ? 2 : places)); return Object.is(r, -0) ? '0' : r.toLocaleString('en-US', { maximumFractionDigits: 3 }); };
const signed = (v) => (v > 0 ? `+${fmt(v)}` : fmt(v).replace('-', '−'));
const GROUP = { m: 'male', f: 'female', u: 'urban', r: 'rural' };

/** Each group's first and last figure, its change, and the difference between the two changes. */
export function contrast(a, b, from, to) {
  const both = [...a.keys()].filter((y) => b.has(y) && y >= from && y <= to).sort((x, y) => x - y);
  if (both.length < 2) return null;
  const [y0, y1] = [both[0], both.at(-1)];
  // published figures carry a few decimals; the sums are rounded to the same, not left with binary noise
  const round = (v) => Number(v.toFixed(6));
  const [a0, a1, b0, b1] = [a.get(y0), a.get(y1), b.get(y0), b.get(y1)];
  const da = round(a1 - a0), db = round(b1 - b0);
  return { y0, y1, a0, a1, b0, b1, da, db, gap0: round(a0 - b0), gap1: round(a1 - b1), did: round(da - db), mid: both.filter((y) => y % 5 === 0 && y > y0 && y < y1).slice(0, 4) };
}

const series = (place, id, from, to) => cached(`wb|${place}|${id}|${from}|${to}`, 12 * 3600_000, async () => {
  const reply = await getJson('World Bank', `${API}/country/${place}/indicator/${id}?format=json&date=${from}:${to}&per_page=200`, { timeoutMs: 12000 });
  const rows = reply?.[1] ?? [];
  const m = new Map(rows.filter((r) => r.value !== null).map((r) => [Number(r.date), r.value]));
  m.updated = reply?.[0]?.lastupdated ?? null;
  return m;
});

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** The past release a question names, as the World Bank's archive numbers it: "202610" for 8 October 2026. */
export function releaseIn(question) {
  const said = (plain(question).match(RELEASE) ?? []).join(' ; ');
  const iso = said.match(/\b((?:19|20)\d\d)-(\d\d)-\d\d\b/);
  if (iso) return `${iso[1]}${iso[2]}`;
  const m = said.match(new RegExp(`\\b(${MONTHS.join('|')}) (?:\\d{1,2},? )?((?:19|20)\\d\\d)\\b`));
  return m ? `${m[2]}${String(MONTHS.indexOf(m[1]) + 1).padStart(2, '0')}` : null;
}
/** A series as a past release gave it; empty when the archive has no such release. */
const archived = (place, id, from, to, version) => cached(`wba|${place}|${id}|${from}|${to}|${version}`, 7 * 24 * 3600_000, async () => {
  const reply = await getJson('World Bank', `${API}/sources/57/country/${place}/series/${id}/version/${version}/time/all?format=json&per_page=500`, { timeoutMs: 12000 });
  const rows = (reply?.source?.data ?? []).map((x) => [Number(x.variable?.find((v) => v.concept === 'Time')?.value), x.value]);
  return new Map(rows.filter(([y, v]) => y >= from && y <= to && typeof v === 'number'));
});

/** An answer from national statistics, or null when the question does not ask for them or they are not there. */
export async function answerNational(question) {
  const ask = readNational(question);
  if (!ask) return null;
  const places = placesIn(question, await countries());
  // two groups in one country, or two countries on one measure: anything else is not a two-by-two comparison
  if (places.length !== (ask.split ? 1 : 2)) return null;
  const side = ask.split
    ? ask.split.map((g) => ({ label: GROUP[g], place: places[0].id, pick: (s) => s[g] }))
    : places.map((p) => ({ label: p.name, place: p.id, pick: (s) => s.all }));
  const version = releaseIn(question);
  const read = (await Promise.all(ask.series.map(async (s) => {
    const old = version ? await Promise.all(side.map((x) => archived(x.place, x.pick(s), ask.from, ask.to, version))).catch((err) => { console.error('World Bank archive failed:', err.message); return null; }) : null;
    const past = Boolean(old && contrast(...old, ask.from, ask.to));
    const [a, b] = past ? old : await Promise.all(side.map((x) => series(x.place, x.pick(s), ask.from, ask.to)));
    const c = contrast(a, b, ask.from, ask.to);
    return c && { s, a, b, past, ...c };
  }))).filter(Boolean);
  if (!read.length) return null;

  const [A, B] = side.map((x) => x.label);
  const where = ask.split ? places[0].name : `${A} and ${B}`;
  const sources = read.flatMap(({ s }) => side.map((x) => `https://data.worldbank.org/indicator/${x.pick(s)}?locations=${x.place}`));
  const n = (r, i) => `[${read.indexOf(r) * 2 + i + 1}]`;
  const moved = (r) => (r.did === 0 ? 'the two changed by the same amount' : `the ${A} figure ${r.did > 0 ? 'rose more, or fell less,' : 'rose less, or fell more,'} than the ${B} figure`);
  // the gap itself, larger group first: "women lived 6.6 years longer in 2000 and 6.9 in 2020"
  const unitOf = (r) => (r.s.unit.startsWith('%') ? 'percentage points' : r.s.unit);
  const gapText = read.map((r) => {
    const flip = r.gap0 < 0 || (r.gap0 === 0 && r.gap1 < 0) ? -1 : 1;
    const [hi, lo] = flip < 0 ? [B, A] : [A, B];
    const [g0, g1] = [r.gap0 * flip, r.gap1 * flip], d = Number((g1 - g0).toFixed(6));
    const kind = g1 < 0 ? `reversed (${hi} minus ${lo} changed by ${signed(d)})` : d === 0 ? 'did not change' : `${d > 0 ? 'widened' : 'narrowed'} by ${fmt(Math.abs(d))} ${unitOf(r)}`;
    return `${read.indexOf(r) ? r.s.name.replace(/^./, (x) => x.toUpperCase()) : r.s.name}: ${A} ${fmt(r.a0)} in ${r.y0} to ${fmt(r.a1)} in ${r.y1} (${signed(r.da)}), ${B} ${fmt(r.b0)} to ${fmt(r.b1)} (${signed(r.db)}); the gap (${hi} minus ${lo}) went from ${fmt(g0)} to ${signed(g1).replace('+', '')} ${unitOf(r)}, so it ${kind}`;
  }).join('. ');
  const lead = `In ${where}, ${gapText}.\n\nFor ${where}, the difference-of-differences (${A} change minus ${B} change) is ${read.map((r) => `${signed(r.did)} ${r.s.unit.startsWith('%') ? 'percentage points' : r.s.unit} for ${r.s.name} (${r.y0} to ${r.y1})`).join('; ')}.`;
  const body = read.map((r) => {
    const mids = r.mid.length ? ` In between, ${A} / ${B}: ${r.mid.map((y) => `${y}: ${fmt(r.a.get(y))} / ${fmt(r.b.get(y))}`).join('; ')}.` : '';
    return `${r.s.name[0].toUpperCase()}${r.s.name.slice(1)} (${r.s.unit}). Inputs: ${A} ${fmt(r.a0)} in ${r.y0} and ${fmt(r.a1)} in ${r.y1} ${n(r, 0)}; ${B} ${fmt(r.b0)} in ${r.y0} and ${fmt(r.b1)} in ${r.y1} ${n(r, 1)}. Changes: ${A} ${signed(r.da)}, ${B} ${signed(r.db)}. Difference-of-differences: (${signed(r.da)}) − (${signed(r.db)}) = ${signed(r.did)}, so ${moved(r)}; the ${A}-minus-${B} gap went from ${signed(r.gap0)} to ${signed(r.gap1)}.${mids}`;
  });
  const short = read.some((r) => r.y0 !== ask.from || r.y1 !== ask.to) ? ' Where the years differ from those asked, they are the first and last with a figure for both.' : '';
  const updated = read.map((r) => r.a.updated).find(Boolean);
  const month = version && `${MONTHS[Number(version.slice(4)) - 1]?.replace(/^./, (x) => x.toUpperCase())} ${version.slice(0, 4)}`;
  const release = read.every((r) => r.past) ? ` The figures are from the ${month} release of the World Development Indicators, the one asked for, read from the World Bank's archive of past releases.`
    : updated ? ` The figures are from the World Development Indicators release the World Bank dates ${updated}${month ? `; the ${month} release asked for could not be read, and figures may have been revised between the two` : ''}.` : '';
  const caveat = `This is arithmetic on national estimates: it describes how the gap changed and does not show what caused it.${/\bdemograph/i.test(question) && !SERIES.some((s) => s.ask.test(plain(question))) ? ` The question does not name a measure, so ${read.map((r) => r.s.name).join(', ')} are given.` : ''}${short}${release}`;
  const refs = read.flatMap(({ s }) => side.map((x) => `World Bank, World Development Indicators ${x.pick(s)} (${ask.split ? `${s.name}, ${x.label}` : `${s.name}, ${x.label}`})`)).map((t, i) => `[${i + 1}] ${t} ${sources[i]}`).join('\n');
  return {
    answer: `${lead}\n\n${body.join('\n\n')}\n\n${caveat}\n\nSources:\n${refs}`,
    source_count: sources.length, sources, brief: clip(`World Bank: ${where}, ${read.map((r) => r.s.name).join(', ')}`, 80), method: 'data',
    studies: [], data: read.map((r) => ({ measure: r.s.name, unit: r.s.unit, years: [r.y0, r.y1], [A]: [r.a0, r.a1], [B]: [r.b0, r.b1], change: { [A]: r.da, [B]: r.db }, difference_of_differences: r.did })),
  };
}
