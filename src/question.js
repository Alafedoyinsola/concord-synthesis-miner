// Turns a request ("Summarize what the latest studies say about X across multiple sources") into the
// words worth searching for, and notes whether it asks for recent work.
const BOILER = [
  /\b(?:(?:published|since|after)\s+)+(?:19|20)\d\d\b|\bleading\s+(?=(?:peer|scientific|published|stud|research|papers))/gi,
  // what to list for each study, not what the studies are about
  /\b(?:citing|including|include|listing|list|with|give|giving|cite)\b[^.?;]*\b(?:dois?|citation counts?|venues?|publication years?)\b[^.?;]*/gi,
  /\b(?:the\s+)?(?:main\s+|key\s+)?(?:arguments?|case|points?)\s+(?:for\s+and\s+against|for\s+or\s+against|for|against)\b/gi,
  /\b(?:pros\s+and\s+cons|advantages\s+and\s+disadvantages|benefits\s+and\s+drawbacks|strengths\s+and\s+weaknesses|costs\s+and\s+benefits)\b(?:\s+of)?/gi,
  /\b(?:considering|taking into account|with regard to|in terms of|in the next \d+ years|over the next \d+ years|implementing|adopting)\b/gi,
  /\bwith\s+(?:full\s+|proper\s+|inline\s+)?(?:citations?|references)\b/gi,
  /\b(?:please|kindly|can you|could you|i need|i want|give me|provide|write|prepare|produce)\b/gi,
  /\b(?:summari[sz]e|synthesi[sz]e|review|compare|combine|integrate|gather|collect|consolidate|describe|explain|discuss|assess|evaluate|outline|analy[sz]e)\b(?:\s+and\s+\b(?:summari[sz]e|synthesi[sz]e|review|compare)\b)?/gi,
  /\b(?:the\s+)?(?:latest|recent|current|newest|available|existing|published|peer[- ]reviewed|scientific|academic|empirical|key|main|major)\b/gi,
  /\b(?:research|stud(?:y|ies)|evidence|literature|findings?|papers?|publications?|sources?|reviews?|meta[- ]analys[ei]s|consensus|state of the art|overview|synthesis|summary|conclusions?)\b/gi,
  /\b(?:across|from|using|based on|drawing on)\s+(?:multiple|several|various|different|independent|at least \w+)\b/gi,
  /\b(?:multiple|several|various|different|independent)\b/gi,
  /\b(?:say|says|said|show|shows|suggest|suggests|tell us|know|known|report|indicate|conclude)s?\b/gi,
  /\b(?:into|as)\s+(?:a|one)\s+(?:combined|single|short|brief|coherent)\s+(?:answer|paragraph)?\b/gi,
];
// asks what drives, causes or influences something: that thing is the outcome, not the exposure
export const CAUSE_Q = /\b(?:what (?:drives|causes|influences|determines|explains)|(?:main |key |major )?(?:causes|drivers|determinants|contributors) (?:of|behind)|factors? (?:influencing|driving|behind|affecting|contributing to|shaping|that (?:drive|influence|affect|cause|shape)))\b/i;
const STOP = new Set('according based a an the of on in to for with by at as is are was were be been do does did has have had what which who how why when where whether that this these those it its their there and or but not vs versus between among about regarding concerning over under into than then from up down out more most less very can could will would should may might must also any all some each other such one two three we us our you your i me my people'.split(' '));
// words that carry little topic on their own: searched only when nothing better is left
const WEAK = new Set('effect effects impact impacts influence role relationship association associations link outcome outcomes benefit benefits risk risks use using used improve improves reduce reduces increase increases affect affects cause causes works better best effective effectiveness efficacy safety including across agree disagree where harm harms harmful hike hikes raise raising change changes primary main source sources viability feasibility arguments argument against pros cons implementation adoption factors aspects issues influencing influences influenced affecting key drivers driving determinants contributors contributing support supports positive negative'.split(' '));

// words that make a question about evidence in general, whatever its topic
const GENERIC = new Set('support supports supported positive negative beneficial significant significance real true strong weak good bad work conclusive claim claims hypothesis theory intervention treatment topic question answer result results data trial trials favour favor better treatments interventions'.split(' '));

export const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/['’]s\b/g, '').split(/[^a-z0-9.+-]+/).map((w) => w.replace(/^[.+-]+|[.-]+$/g, '')).filter(Boolean);
export const stem = (w) => (w.length > 4 ? w.replace(/(?:ies|y)$/, 'i').replace(/(?:ing|ed|es|s)$/, '') : w.replace(/s$/, ''));

// Everyday words and the ones study titles use for the same thing. A language model, when configured,
// proposes these for each question instead; this list is what is used without one.
const SAME = [
  ['longevity', 'mortality', 'lifespan', 'life expectancy', 'survival'], ['coffee', 'caffeine'], ['employee', 'worker', 'workforce'], ['productivity', 'job performance', 'work performance'],
  ['remote work', 'telework', 'work from home', 'working from home', 'telecommuting', 'hybrid work', 'remote working'], ['medication', 'pharmacotherapy', 'drug therapy', 'hypnotics', 'pharmacological'],
  ['cognitive behavioural therapy', 'cognitive behavioral therapy', 'cognitive behavioural treatment', 'cbt', 'cbt-i'], ['heart attack', 'myocardial infarction'], ['high blood pressure', 'hypertension'],
  ['microplastics', 'microplastic', 'nanoplastics'], ['obesity', 'overweight', 'weight loss'], ['children', 'pediatric', 'paediatric', 'adolescents'], ['cancer', 'neoplasm', 'tumour', 'tumor'],
  ['exercise', 'physical activity', 'physical training'], ['depression', 'depressive'], ['anxiety', 'anxious'], ['social media', 'social networking'], ['artificial intelligence', 'machine learning', 'deep learning', 'generative ai'],
  ['climate change', 'global warming'], ['nuclear energy', 'nuclear power'], ['four-day work week', 'four-day week', 'compressed work week', 'reduced working hours'], ['electric vehicles', 'electric cars', 'battery electric'], ['intermittent fasting', 'time-restricted eating', 'alternate-day fasting'], ['stroke', 'cerebrovascular'], ['folic acid', 'folate'],
  ['vaccine', 'vaccination', 'immunization', 'immunisation'], ['elderly', 'older adults', 'aged'], ['jobs', 'employment', 'unemployment'], ['stability', 'degradation', 'durability'], ['glp-1', 'glucagon-like peptide-1', 'semaglutide', 'liraglutide'],
  // drug classes, as named in full and as titles shorten them
  ['sodium-glucose cotransporter 2 inhibitors', 'sodium-glucose cotransporter-2 inhibitors', 'sodium-glucose co-transporter 2 inhibitors', 'sglt2 inhibitors', 'sglt-2 inhibitors', 'sglt2i'],
  ['proton pump inhibitors', 'ppis'], ['selective serotonin reuptake inhibitors', 'ssris'], ['nonsteroidal anti-inflammatory drugs', 'non-steroidal anti-inflammatory drugs', 'nsaids'],
  ['immune checkpoint inhibitors', 'pd-1 inhibitors', 'pd-l1 inhibitors', 'checkpoint inhibitors'], ['angiotensin-converting enzyme inhibitors', 'ace inhibitors'], ['direct oral anticoagulants', 'doacs', 'noacs'],
  ['dipeptidyl peptidase-4 inhibitors', 'dpp-4 inhibitors'], ['pcsk9 inhibitors', 'evolocumab', 'alirocumab'],
];
const PHRASES = [...SAME.flat().filter((x) => x.includes(' ')), 'minimum wage', 'solar cell', 'solar cells', 'heart failure', 'preserved ejection fraction', 'receptor agonists', 'type 2 diabetes', 'type 1 diabetes', 'blood pressure', 'mental health', 'human health', 'gut microbiome', 'air pollution', 'carbon tax', 'supply chain', 'long covid', 'vitamin d', 'vitamin c', 'red meat', 'screen time', 'sleep deprivation', 'universal basic income', 'renewable energy', 'quantum computing', 'gene editing', 'heat pumps', 'interest rates', 'economic growth'].sort((a, b) => b.length - a.length);

export const groupOf = (term) => { const g = SAME.find((x) => x.some((y) => y === term || stem(y) === stem(term))); return g ? [term, ...g.filter((y) => y !== term)] : [term]; };

const STUDIES = '(?:published|publications?|stud(?:y|ies)|research|papers?|literature|articles?|evidence|reviews?|trials?|work)';
/** The publication years a question limits its studies to: "studies published since 2022" -> { from: 2022 }. */
export function yearLimits(q, now = new Date().getFullYear()) {
  const near = (re) => q.match(new RegExp(`\\b${STUDIES}\\b[^.?;]{0,60}?\\b${re}`, 'i')) ?? null;
  const ok = (y) => y >= 1990 && y <= now;
  let m = near('(?:between|from)\\s+((?:19|20)\\d\\d)\\s*(?:and|to|-|–|until|through)\\s*((?:19|20)\\d\\d)\\b');
  if (m && ok(+m[1]) && +m[2] >= +m[1]) return { from: +m[1], to: +m[2] };
  m = near('(since|after|from)\\s+(?:[a-z]+\\s+)?((?:19|20)\\d\\d)\\b');
  if (m && ok(+m[2])) return { from: +m[2] + (/after/i.test(m[1]) && +m[2] < now ? 1 : 0), to: null };
  m = near('(?:last|past)\\s+(\\d{1,2}|two|three|five|ten)\\s+years\\b');
  if (m) return { from: now - (Number(m[1]) || { two: 2, three: 3, five: 5, ten: 10 }[m[1].toLowerCase()]), to: null };
  return { from: null, to: null };
}

/** The aspects a question lists to consider ("considering cost, safety and noise"), one group each. */
/**
 * "whether A and B improve C": two separate things, each with its own literature. The two concept
 * groups, or null; a question on the two used together is about one thing.
 */
export function pairAsked(question, groups) {
  const q = String(question).toLowerCase();
  if (/\b(?:combin\w+|together|plus|synerg\w+|interact\w*|co-?administ\w+|adjunct\w*)\b/.test(q)) return null;
  const m = q.match(/\b((?:[\p{L}\p{N}-]+ ){0,4}[\p{L}\p{N}-]+) and ((?:[\p{L}\p{N}-]+ ){0,4}?[\p{L}\p{N}-]+) (?:(?:each|both|can|may|might|actually|really|do|does) )*(?:improves?|reduces?|prevents?|lowers?|helps?|increases?|affects?|influences?|protects?|works?|raises?|decreases?|cuts?|slows?|treats?|boosts?)\b/u);
  if (!m) return null;
  const naming = (part) => groups.find((g) => g.some((t) => t.length > 3 && part.includes(t)));
  const [a, b] = [naming(m[1]), naming(m[2])];
  return a && b && a !== b ? [a, b] : null;
}

/** The two concept groups a question sets against each other ("A vs B", "compare A with B"), or null. */
export function versusAsked(question, groups) {
  // "Open-Weight LLMs (Llama/Qwen/Mistral)": what stands in brackets is other names or examples of that side
  const inside = [];
  const q = String(question).toLowerCase().replace(/[`"'“”‘’*]/g, '').replace(/\s*\(([^()]*)\)/g, (_, s) => `‹${inside.push(s) - 1}›`).replace(/\s+/g, ' ');
  const m = q.match(/^(.*?)\s(?:vs\.?|versus|compared (?:with|to|against))\s(.*)$/) ?? q.match(/\b(?:compar(?:e|ing|ison (?:of|between))|differences? between)\s(.*?)\s(?:and|with|to|against)\s(.*)$/);
  if (!m) return null;
  const given = (t) => [...t.matchAll(/‹(\d+)›/g)].flatMap((x) => inside[x[1]].replace(/^(?:e\.?g\.?|such as|like|including|i\.?e\.?),?\s+/, '').split(/\s*[/,;]\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/)).map((x) => x.trim()).filter((x) => x.length > 2 && x.split(' ').length <= 3 && /^[a-z][a-z0-9 .+-]*$/.test(x) && !/^(?:etc\.?|others?)$/.test(x)).slice(0, 4);
  const plain = (t) => t.replace(/‹\d+›/g, '');
  // only the first side's own brackets, and those at the head of the second
  const names = [given(m[1]), given(m[2].split(/[,.?;:]|\s(?:on|across|for|in|as|at|by|with|when|regarding|considering|under|to|over)\s/)[0])];
  const withNames = (g, i) => (names[i].some((t) => !g.includes(t)) ? [...new Set([g[0], ...names[i], ...g.slice(1)])].slice(0, 7) : g);
  [m[1], m[2]] = [plain(m[1]), plain(m[2])];
  const before = m[1].split(' ').slice(-6).join(' '); const after = m[2].split(' ').slice(0, 6).join(' ');
  // the group named closest to the word that sets them against each other
  const nearest = (text, end) => groups.map((g) => ({ g, at: Math.max(...g.filter((t) => t.length > 2).map((t) => { const i = end ? text.lastIndexOf(t) : text.indexOf(t); return i < 0 ? -1e9 : end ? i + t.length : -i; }), -1e9) })).filter((x) => x.at > -1e9).sort((x, y) => y.at - x.at)[0]?.g;
  const a = nearest(before, true); const b = nearest(after, false);
  if (a && b && a !== b) return [withNames(a, 0), withNames(b, 1)];
  // the plan may take the two for one subject, or leave one out: then the question's own words name them
  if (!a && !b) return null;
  const tidy = (t) => t.replace(/^.*\b(?:synthesi[sz]e|compare|comparing|comparison (?:of|between)|between|evaluate|assess|review|summari[sz]e|analy[sz]e|contrast)\s+/, '').replace(/^(?:the|how|do|does|is|are)\s+/, '').trim();
  const x = tidy(m[1]); const y = m[2].split(/[,.?;:]|\s(?:on|across|for|in|as|at|by|with|when|regarding|considering|and|under|to|over)\s/)[0].trim();
  const fit = (t) => t && t.split(' ').length <= 4 && !/\d|\b(?:of|in|on|for|and|to|with)\b/.test(t);
  if (!fit(x) || !fit(y) || x === y) return null;
  const own = (t, u) => words(t).map(stem).filter((w) => !words(u).map(stem).includes(w));
  const [ox, oy] = [own(x, y), own(y, x)];
  if (!ox.length || !oy.length) return null;
  const all = groups.flat(); const has = (t, w) => words(t).map(stem).some((v) => w.includes(v));
  // "proprietary api llms" beside "open-weight llms": titles say "proprietary llms"
  const kind = (t, u) => { const w = t.split(' '); return w.length === 3 && stem(w[2]) === stem(u.split(' ').pop()) ? [`${w[0]} ${w[2]}`] : []; };
  // a concept with one side's word and none of the other's is that side's, all its synonyms with it
  const whole = (w, o) => groups.filter((g) => g.some((t) => has(t, w)) && !g.some((t) => has(t, o))).flat();
  const side = (t, u, w, o) => [...new Set([t, ...kind(t, u), ...all.filter((z) => has(z, w) && !has(z, o)), ...whole(w, o)])];
  return [withNames(side(x, y, ox, oy).slice(0, 7), 0), withNames(side(y, x, oy, ox).slice(0, 7), 1)];
}

/** What a comparison is to be made on: "across proving cost, finality latency, and EVM equivalence". */
export function comparedOn(question) {
  const m = String(question).replace(/[`"“”*]/g, '').match(/\b(?:across|in terms of|with respect to|with regard to|considering|based on|covering)\s+([^.?;:]+)/i);
  const items = (m?.[1] ?? '').split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).map((x) => x.replace(/^(?:the|their|its|both)\s+/i, '').trim().toLowerCase()).filter(Boolean);
  return items.length >= 2 && items.length <= 6 && items.every((x) => x.split(/\s+/).length <= 4) ? items : [];
}

/** A point of comparison with the word papers use for it: "finality model" is written about as "finality", "attack economics" as "attack". */
export function pointWords(group) {
  const bare = group[0].replace(/\s+(?:models?|economics|footprints?|profiles?|characteristics|properties|behaviou?rs?|guarantees|assumptions|considerations|aspects|mechanics)$/, '');
  // "privacy-regulated enterprise deployments" are written about under "privacy"
  const core = group[0].match(/^(privacy|safety|cost|security|latency|energy|resource|compliance)-(?:regulated|sensitive|critical|constrained|conscious|focused)\b/)?.[1];
  return [...new Set([...group, bare, ...(core ? [core] : [])])];
}

// "non-drug therapies" is a family of treatments: a search on the phrase finds one or two of them
const NON_DRUG = /\b(?:non-?\s?drug|drug-free|non-?\s?pharmac\w+|without (?:drugs|medication|medicines?))\b/i;
const NON_DRUG_KINDS = [['exercise', 'physical activity', 'exercise therapy'], ['cognitive behavioral therapy', 'cognitive behavioural therapy', 'cognitive-behavioral', 'cognitive behavioural', 'psychological therapies', 'psychological interventions'], ['mindfulness', 'meditation'], ['acupuncture'], ['spinal manipulation', 'manipulative therapy', 'manual therapy', 'massage']];
/** The condition and the kinds of treatment to read about, for a question on non-drug treatment as a whole; else null. */
export function treatmentFamily(question, groups) {
  if (!NON_DRUG.test(question) || !/\b(?:therap\w*|treatments?|interventions?|approach\w*|management|options|care)\b/i.test(question)) return null;
  const q = String(question).toLowerCase();
  // one kind named in the question is what it is about
  if (NON_DRUG_KINDS.some((g) => g.some((t) => q.includes(t)))) return null;
  const condition = groups.find((g) => q.includes(g[0]) && !NON_DRUG.test(g[0]) && !/\b(?:therap\w*|treatments?|interventions?|relief|improvement|function|management|quality of life|outcomes?|reduction)\b/i.test(g[0]));
  return condition ? { condition, kinds: NON_DRUG_KINDS } : null;
}

export function listedAspects(question) {
  const m = String(question).match(/\b(?:considering|taking into account|in terms of|with (?:regard|respect|attention) to|covering|addressing)\s+([^.?;:]+)/i);
  if (!m) {
    // "for and against X as a solution to Y": a remedy is argued on whether it helps with Y, its cost and its risks
    const y = FOR_AGAINST.test(question) && String(question).match(/\bas (?:an?|the) (?:\w+ )?(?:solution|response|answer|remedy|alternative|means|way|tool|strategy) (?:to|for|of|against) (?:(?:fight|fighting|tackle|tackling|address|addressing|combat|combating|mitigate|mitigating|reduce|reducing) )?([a-z][a-z -]*?)(?=\s*(?:[,.?;:]|$|\b(?:based|according|using|drawing|from|in|over|considering)\b))/i)?.[1].trim().toLowerCase();
    return y && y.split(/\s+/).length <= 3 ? [[y], ['cost'], ['safety']] : [];
  }
  const list = m[1].replace(/\s*,?\s*\b(?:based on|according to|using|drawing on|citing|with|from|in the (?:next|last|past)|over the)\b.*$/i, '');
  const items = list.split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or|as well as)\s+/i).map((x) => x.replace(/^(?:both|the|its|their)\s+/i, '').trim().toLowerCase()).filter(Boolean);
  // one item, or a long one, is a clause of the question rather than a list of aspects
  return items.length >= 2 && items.length <= 5 && items.every((x) => x.split(/\s+/).length <= 3) ? items.slice(0, 3).map((x) => [x]) : [];
}

const TASK_TERM = /^(?:(?:main|key)\s+)?(?:(?:(?:main|key|headline)\s+)(?:numbers|figures|statistics|data|findings|results|facts|points|takeaways)|arguments?|pros|cons|debates?|benefits|drawbacks|advantages|disadvantages|evidence|verdicts?|consensus|trials?|reviews?|(?:[a-z]+\s+){0,2}(?:research|studies|literature|reports?|evidence|reviews|trials)|(?:socio-?)?(?:economic|social|sociological|societal|overall)\s+(?:impacts?|effects?|implications?|consequences?|aspects?|factors?))$/i;
/** Concepts without those that only say what kind of answer or source is wanted ("arguments", "economic research"). */
export const withoutTask = (concepts) => { const kept = concepts.filter((c) => !TASK_TERM.test(c[0])); return kept.length ? kept : concepts; };

const DIGITS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, ten: 10, twelve: 12 };
/** A term with a number word also in digits, and "work week" also as one word: titles use either. */
export function spellings(group) {
  const out = [...group];
  for (const t of group) {
    const n = t.replace(/^(two|three|four|five|six|seven|eight|ten|twelve)(?=[-\s])/, (w) => DIGITS[w]);
    for (const x of [n, n.replace(/\bwork week\b/, 'workweek'), t.replace(/\bwork week\b/, 'workweek')]) if (!out.includes(x)) out.push(x);
  }
  // the searches use the first seven: the spellings of the main name come before further synonyms
  const main = out.filter((x) => x !== out[0] && !group.includes(x));
  return [out[0], ...main, ...group.slice(1)].slice(0, 9);
}

const FOR_AGAINST = /\b(?:for\s+(?:and|or)\s+against|pros\s+and\s+cons|advantages\s+and\s+disadvantages|benefits\s+and\s+(?:drawbacks|risks))\b/i;
/**
 * What to search for when the question lists aspects: its topic, without concepts the plan added that
 * the question never names ("nuclear power adoption"). The case for and against something has one topic.
 */
export const forAgainst = (question) => FOR_AGAINST.test(question);
/** What titles call the two sides of a case for and against something, and the reviews that weigh them. */
export const BOTH_SIDES = [
  ['benefits', 'impact', 'outcomes', 'effects', 'advantages', 'improves', 'improvements'],
  ['challenges', 'barriers', 'resistance', 'drawbacks', 'limitations', 'concerns', 'critique', 'obstacles', 'pitfalls', 'trade-offs'],
  ['review', 'systematic review', 'meta-analysis', 'evidence'],
];
export function topicOnly(question, concepts, listed = true) {
  if (listed && FOR_AGAINST.test(question)) return concepts.slice(0, 1);
  const text = ` ${words(question).map(stem).join(' ')} `;
  const kept = concepts.filter((c, i) => i === 0 || c.some((t) => text.includes(` ${words(t).map(stem).join(' ')} `)));
  return kept;
}

/**
 * Concepts left after dropping those the question only lists to consider: in "arguments for nuclear
 * energy, considering safety and economic viability" a paper need not name safety to be relevant.
 */
export function withoutAspects(question, concepts) {
  const at = question.search(/\b(?:considering|taking into account|in terms of|with (?:regard|respect|attention) to|covering|addressing)\b/i);
  if (at < 0) return concepts;
  const [before, after] = [question.slice(0, at), question.slice(at)].map((x) => ` ${words(x).map(stem).join(' ')} `);
  const inside = (t, text) => text.includes(` ${words(t).map(stem).join(' ')} `);
  const kept = concepts.filter((c) => c.some((t) => inside(t, before)) || !inside(c[0], after));
  return kept.length ? kept : concepts;
}

export function readQuestion(question) {
  const q = String(question).replace(/\s+/g, ' ').trim();
  let t = ` ${q.toLowerCase()} `;
  for (const re of BOILER) t = t.replace(re, ' ');
  const found = [];
  for (const ph of PHRASES) {
    const re = new RegExp(`(?<![a-z0-9-])${ph.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(?![a-z0-9-])`, 'g');
    const at = t.search(re);
    if (at >= 0) { found.push({ at, w: ph }); t = t.replace(re, (m) => ' '.repeat(m.length)); }
  }
  for (const m of t.matchAll(/[a-z0-9][a-z0-9.+-]*/g)) {
    const w = m[0].replace(/[.+-]+$/, '');
    if (!STOP.has(w) && (w.length > 1 || /\d/.test(w))) found.push({ at: m.index, w });
  }
  found.sort((a, b) => a.at - b.at);
  const seen = new Set();
  const all = found.map((x) => x.w).filter((w) => !seen.has(stem(w)) && seen.add(stem(w)));
  // test conditions ("25 degC", "1200 V") are not what titles name; a year is kept
  const plain = all.filter((w) => !/^(?:\d+(?:\.\d+)?|deg[cf]|kv|mv|ma|khz|mhz|ghz)$/.test(w) || /^(?:19|20)\d\d$/.test(w));
  const core = (plain.length >= 2 ? plain : all).filter((w) => !WEAK.has(w));
  const terms = (core.length ? core : all).slice(0, 6);
  // two words of one group ("remote work" and "telework") are one concept
  const concepts = [];
  for (const w of terms) if (!concepts.some((c) => c.includes(w))) concepts.push(groupOf(w));
  return { question: q, terms: concepts.map((c) => c[0]), concepts, noTopic: terms.every((w) => WEAK.has(w) || GENERIC.has(w)), causeOf: CAUSE_Q.test(q),
    ...yearLimits(q), peerReviewed: /\bpeer[- ]reviewed\b/i.test(q), latest: /\b(?:latest|newest|most recent|recent)\b/i.test(q),
    details: /\b(?:dois?|citation counts?|times cited|number of citations|venues?)\b/i.test(q), leading: /\b(?:leading|landmark|seminal|influential|(?:most|highly)[- ]cited|top[- ]cited)\b/i.test(q), recent: /\b(?:latest|recent|newest|current|since 20\d\d|202[4-9])\b/i.test(q) };
}

/** "emission reduction" is found under "emissions": titles name the quantity and the change apart. */
export function withQuantity(group) {
  const quantity = [];
  for (const t of group) {
    const m = t.match(/^(?:reduc(?:ing|ed|tion of|tion in)|lower(?:ing|ed)|cut(?:ting)?|decreas(?:ing|e in)) (.+)$/)?.[1] ?? t.match(/^(.+) (?:reductions?|abatement|mitigation|decreases?|cuts)$/)?.[1];
    if (m && !/^(?:risks?|costs?|harm|pain|stress|noise|dose|time|weight)$/.test(m)) for (const x of [m, /^emission$/.test(m) ? 'emissions' : null]) if (x && !quantity.includes(x)) quantity.push(x);
  }
  // the searches that take one term per concept use the first: the quantity finds more than the change in it
  return [...new Set([...quantity.sort((a, b) => b.endsWith('s') - a.endsWith('s')), ...group])].slice(0, 9);
}

/** Whether the question asks for the harms beside the benefit. */
export const HARMS_ASKED = /\b(?:downsides?|harms?|risks and benefits|benefits and risks|drawbacks?|side[- ]effects?|adverse (?:effects?|events?)|trade-?offs?)\b/i;
const HARM_TERM = /^(?:\w+ )?(?:side[- ]effects?|adverse (?:effects?|events?|reactions?)|harms?|safety|downsides?|risks|complications?|tolerability)$/i;
const FIRST = /\bfirst(?:-ever|[- ]time)? (?:heart attacks?|myocardial infarctions?|strokes?|(?:cardiovascular|cardiac|coronary|heart) events?)\b|\bprimary prevention\b/i;
/**
 * The plan's concepts put as the studies put them. Preventing a "first heart attack" is "primary prevention" in
 * every title on it, and harms have reviews of their own, so asking for both in one paper finds neither.
 */
export function asStudied(question, concepts) {
  const c = HARMS_ASKED.test(question) && concepts.length > 2 ? concepts.filter((g, i) => !i || !HARM_TERM.test(g[0])) : concepts;
  if (!FIRST.test(question) || c.length < 2 || c.some((g) => g.includes('primary prevention'))) return c;
  const at = c.findIndex((g, i) => i && g.some((t) => /heart attack|infarction|stroke|cardi|coronary|prevent/i.test(t)));
  return at < 0 ? c : c.filter((g, i) => i === at || !g.some((t) => /prevent|heart attack|infarction|cardiovascular/i.test(t)) || !i).map((g) => (g === c[at] ? ['primary prevention', 'without cardiovascular disease', 'without prior cardiovascular disease'] : g));
}
