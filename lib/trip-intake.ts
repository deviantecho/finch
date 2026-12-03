import { validDate } from './finance';

const fields = ['origin', 'timing', 'duration', 'travelers', 'scope'] as const;
export type TripIntakeField = typeof fields[number];
export type TripScopeCategory = 'transport' | 'stay' | 'meals' | 'localTransport' | 'entry' | 'insurance' | 'activities';
export type TripIntakeDetails = { origin?: string; timing?: string; duration?: string; travelers?: number };
export type TripIntake = {
  details: TripIntakeDetails;
  scope?: { mode: 'include' | 'exclude' | 'all'; categories: TripScopeCategory[]; excluded?: TripScopeCategory[] };
  issue?: { field: TripIntakeField; prompt: string };
  defer?: TripIntakeField;
};

const questions: Record<TripIntakeField, string> = {
  origin: 'Where are you leaving from?',
  timing: 'When are you traveling? A named month or a full date is enough.',
  duration: 'How many days or nights will you be away?',
  travelers: 'How many travelers should this budget cover?',
  scope: 'What should the cap cover? List the costs, or say “all-in” for the full trip.',
};

export function tripIntakeQuestion(field: TripIntakeField) {
  return questions[field];
}

export function nextTripIntakeField(details: TripIntakeDetails, hasScope: boolean, deferred: readonly TripIntakeField[] = []) {
  return fields.find(field => !deferred.includes(field) && !(field === 'scope' ? hasScope : details[field]));
}

const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const month = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const day = '\\d{1,2}(?:st|nd|rd|th)?';
const span = '\\s*(?:-|–|—|to|through)\\s*';
const year = '(?:19|20|21)\\d{2}';
const daySpan = day + '(?:' + span + day + ')?';
const dateBody = '(?:' + daySpan + '\\s+' + month + '\\.?(?:\\s+' + year + ')?|' + month + '\\.?(?:\\s+(?:' + year + '|' + daySpan + '(?:\\s+' + year + ')?))?)';
const qualifier = '(?:(early|mid|late|next|this)\\s+)?';
const namedTiming = new RegExp('^' + qualifier + dateBody + '$', 'i');
const locatedTiming = new RegExp('\\b(?:in|on|during|around)\\s+(' + qualifier + dateBody + '|\\d{4}-\\d{1,2}(?:-\\d{1,2})?)\\b', 'gi');
const choiceTiming = new RegExp('\\b' + month + '(?:\\s+' + year + ')?\\s+or\\s+' + month + '\\b', 'i');
const namedDateComma = new RegExp('(\\b' + month + '\\.?\\s+' + day + '),\\s*(?=' + year + '\\b)', 'gi');
const relativeTiming = /^(?:(?:next|this)\s+(?:week(?:end)?|month|year|spring|summer|autumn|fall|winter)|today|tomorrow)$/i;

function readTiming(raw: string): string | false | undefined {
  const text = raw.trim().replace(/^(?:by|in|on|during|around)\s+/i, '').replace(/[.!]$/, '');
  if (/^\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/.test(text)) return false;
  if (relativeTiming.test(text)) return text.toLowerCase();
  const isoRange = /^(\d{4}-\d{2}-\d{2})\s*(?:to|through|[–—])\s*(\d{4}-\d{2}-\d{2})$/i.exec(text);
  if (isoRange) return validDate(isoRange[1]) && validDate(isoRange[2]) && isoRange[1] <= isoRange[2] ? isoRange[1] + ' to ' + isoRange[2] : false;
  const namedRange = /^(.+?)\s+(?:to|through)\s+(.+)$/i.exec(text);
  if (namedRange && namedTiming.test(namedRange[1]) && namedTiming.test(namedRange[2])) {
    const first = readTiming(namedRange[1]);
    const last = readTiming(namedRange[2]);
    return first && last ? first + ' to ' + last : false;
  }
  if (/^\d{4}-\d{1,2}(?:-\d{1,2})?$/.test(text)) return validDate(text.length === 7 ? text + '-01' : text) ? text : false;
  const named = namedTiming.exec(text);
  if (!named) return;
  const monthMatch = new RegExp('\\b' + month + '\\b', 'i').exec(text);
  if (!monthMatch) return;
  const index = months.findIndex(value => value.toLowerCase().startsWith(monthMatch[0].toLowerCase().slice(0, 3)));
  const yearMatch = new RegExp('\\b' + year + '\\b').exec(text);
  const days = [...text.replace(new RegExp(year), '').matchAll(/\d{1,2}/g)].map(part => Number(part[0]));
  if (days.some(value => !validDate((yearMatch?.[0] ?? '2000') + '-' + String(index + 1).padStart(2, '0') + '-' + String(value).padStart(2, '0'))) ||
      (days.length === 2 && days[0] > days[1])) return false;
  return [named[1]?.toLowerCase(), months[index], days.length ? days.join('–') : undefined, yearMatch?.[0]].filter(Boolean).join(' ');
}

const numberWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const unitsNumber = '(?:[+\\-−]?\\d{1,4}(?:\\.\\d+)?|' + numberWords.join('|') + ')';
const durationPattern = new RegExp('(?<![\\p{L}\\p{N}\\p{Sc}./+-])(' + unitsNumber + ')[\\s-]*(days?|nights?|weeks?)\\b(?!\\s+ago\\b)', 'giu');
const travelerPattern = new RegExp('(?<![\\p{L}\\p{N}\\p{Sc}./+-])(' + unitsNumber + ')\\s*(travell?ers?|people|persons?|adults?|children|child|kids?|infants?|babies|baby|guests?)\\b', 'giu');
const groupPattern = new RegExp('(?:\\b(?:party|group) of\\s+(' + unitsNumber + ')\\b|\\b(' + unitsNumber + ')\\s+of us\\b)', 'gi');
const numberOnly = new RegExp('^(' + unitsNumber + ')[.!]?$', 'i');
const monetary = /(?:\p{Sc}|\b(?:inr|usd|eur|gbp|myr|sgd|cad|aud|chf|jpy|rs\.?)\s*)\s*[+-]?\d|\b\d[\d,.]*\s*(?:lakh(?:s)?|lac(?:s)?|thousand|million|crore|[km])\b/iu;
const quote = /\b(?:cost(?:s|ing)?|quoted?|prices?|payment|amount|fees?)\s*(?::|is|are|at|of|for|\d|\p{Sc})|\/\s*(?:night|day|person)\b|\bper\s+(?:night|day|person)\b/iu;
const genericRead = /^(?:(?:please|can you|could you)\s+)*(?:what|which|why|when|how|where|show|review|calculate|compare|check|tell me|should|could|can|did|do|does|are|is|will)\b/i;
const newPlan = /^(?:(?:please|help me|i (?:want|need) to)\s+)*(?:plan|start|create|draft|make|organize|budget for)\b/i;
const otherAction = /^(?:(?:please|can you|could you)\s+)*(?:log|record|add|save|cancel|discard|delete|transfer|spent|paid|earned|income|transactions|bills|monthly budget|new plan)\b/i;
const labels = /^(origin|departure(?: city)?|depart(?:ing)? from|from|date(?:s)?|travel dates?|when|timing|duration|length|how long|travell?ers?|people|party size|group size|scope|coverage|covers|includes?|budget covers)\s*[:=]\s*(.+)$/i;
const originCue = /\b(?:from|out of)\s+([\p{L}][\p{L}\p{M} .’'()\-]{0,64}?)(?=\s+(?:(?:in|on|during|around|to|for|with)\b|and\s+(?:\d|one|two|three|four|we|i)\b)|$)/iu;
const city = /^[\p{L}][\p{L}\p{M} .’'-]*(?:\s+\([A-Z]{3}\))?$/u;
const notCity = /\b(?:trip|travel|leave|go|going|stay|hotel|flight|meals?|food|tickets?|visa|expenses?|salary|money|budget|costs?|spend|tell|choose|paid|thanks|fine|okay|ok|yes|no|not|maybe|unknown|sure|late|early|soon|later|or|and)\b/i;

function count(value: string) {
  const index = numberWords.indexOf(value.toLowerCase());
  return index >= 0 ? index : Number(value.replace('−', '-'));
}

function reasonableCount(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 999;
}

export function isBareTripIntakeNumber(message: string) {
  return numberOnly.test(message.trim());
}

function cityName(value: string) {
  const text = value.trim().replace(/^(?:from|out of)\s+/i, '').replace(/[.!]$/, '');
  if (text.length > 65 || !city.test(text) || notCity.test(text) || numberOnly.test(text) || readTiming(text) !== undefined) return;
  return text === text.toLowerCase() ? text.replace(/(^|[\s-])(\p{Ll})/gu, (_, border: string, letter: string) => border + letter.toUpperCase()) : text;
}

const categories: [TripScopeCategory, RegExp][] = [
  ['transport', /\b(?:flights?(?:\s+tickets?)?|airfares?|plane(?:\s+tickets?)?|getting there(?: and back)?|long[- ]distance transport|(?:train|bus) tickets?|round[- ]trip transport)\b/gi],
  ['stay', /\b(?:stay|hotels?|accommodations?|lodging|hostels?|airbnb|rooms?)\b/gi],
  ['meals', /\b(?:food|meals?|dining|groceries|breakfast|lunch|dinner)\b/gi],
  ['localTransport', /\b(?:local transport(?:ation)?|local travel|transit|airport transfers?|taxis?|metro|bus passes?|commuting)\b/gi],
  ['entry', /\b(?:visas?|entry fees?|visa fees?|passports?)\b/gi],
  ['insurance', /\b(?:travel insurance|insurance)\b/gi],
  ['activities', /\b(?:activities|tours?|tourism|sightseeing|(?:tourist )?attractions?|excursions?|entertainment)\b/gi],
];

function scopeNames(input: string, loose: boolean) {
  const names: TripScopeCategory[] = [];
  let rest = input;
  for (const [key, pattern] of categories) {
    const next = rest.replace(pattern, ' ');
    if (rest !== next) names.push(key);
    rest = next;
  }
  rest = rest.replace(/\b(?:round[- ]?trip|going and back|there and back|both ways|return|only|just|for everyone|please|the|and|plus)\b/gi, ' ');
  return !loose && /[\p{L}\p{N}]/u.test(rest) ? [] : names;
}

function labeledField(label: string): TripIntakeField {
  if (/origin|depart|^from$/i.test(label)) return 'origin';
  if (/date|when|timing/i.test(label)) return 'timing';
  if (/duration|length|how long/i.test(label)) return 'duration';
  if (/people|travel|size/i.test(label)) return 'travelers';
  return 'scope';
}

function deferField(text: string, expected?: TripIntakeField) {
  if (/\b(?:dates?|timing)\s*(?:(?:are|is|:)\s*)?(?:flexible|unknown|undecided)\b|\b(?:no fixed dates?|flexible dates?)\b/i.test(text)) return 'timing';
  if (/\b(?:don['’]?t know|not sure|undecided|haven['’]?t decided)\b.{0,35}\b(?:how long|how many days|duration|length of stay)\b/i.test(text)) return 'duration';
  if (expected && /^(?:skip|not sure(?: yet)?|still deciding|undecided|don['’]?t know(?: yet)?|no idea(?: yet)?|unknown|flexible|later|tbd|haven['’]?t decided)[.!]?$/i.test(text)) return expected;
}

/** Extract trip facts from a conversational answer without treating them as a price. */
export function parseTripIntake(message: string, expected?: TripIntakeField, opening = false): TripIntake | null {
  const text = message.trim().replace(/^(?:actually|correction|update)\s*[,:\s]\s*/i, '');
  if (!text || genericRead.test(text) || otherAction.test(text) || (!opening && newPlan.test(text)) || /\?$/.test(text)) return null;
  const parts = text.replace(namedDateComma, '$1 ').split(/(?<!\d),|,(?!\d)|[;\n|]+/).map(part => part.trim()).filter(Boolean);
  const issues: Partial<Record<TripIntakeField, string>> = {};
  const origins = new Set<string>();
  const times = new Set<string>();
  const durations = new Map<string, number>();
  const people = new Map<string, number>();
  const included = new Set<TripScopeCategory>();
  const excluded = new Set<TripScopeCategory>();
  const looseCities: string[] = [];
  const bareCounts: number[] = [];
  let solo = false;
  let allIn = false;

  for (const part of parts) {
    const labeled = labels.exec(part);
    const field = labeled && labeledField(labeled[1]);
    const value = labeled?.[2] ?? part;
    const isMoney = monetary.test(value) || quote.test(value);
    const explicitOrigin = field === 'origin' ? value : originCue.exec(value)?.[1];
    if (explicitOrigin && !quote.test(value)) {
      const name = cityName(explicitOrigin);
      if (name) origins.add(name);
      else if (field === 'origin' && !deferField(value, 'origin') || /\b(?:from|out of) .+\bor\b/i.test(value)) issues.origin = 'Use one departure city.';
    }

    const negativeTiming = /^(?:not|no longer)\b/i.test(value);
    const timing = negativeTiming ? undefined : readTiming(value);
    if (timing) times.add(timing);
    else if (timing === false && (!isMoney || field === 'timing')) issues.timing = 'Use a named month or an unambiguous date such as 2027-01-14.';
    else if (!negativeTiming && !quote.test(value)) for (const match of value.matchAll(locatedTiming)) {
      const found = readTiming(match[1]);
      if (found) times.add(found);
      if (found === false) issues.timing = 'That date is invalid. Enter a valid month or date.';
    }
    if (!isMoney && choiceTiming.test(value)) issues.timing = 'Which one date or month should I use?';

    if (!quote.test(value)) {
      const durationsFound = [...value.matchAll(durationPattern)];
      const travelersFound = [...value.matchAll(travelerPattern)];
      const alternatives = /\b(?:or|between)\b|\d\s*[–—-]\s*\d/.test(value.replace(/\b\d{4}-\d{2}(?:-\d{2})?\b/g, ''));
      if (alternatives && durationsFound.length) issues.duration = 'Use one duration in days or nights.';
      if (alternatives && travelersFound.length) issues.travelers = 'Use one traveler count.';
      for (const [, raw, unit] of durationsFound) {
        const number = count(raw);
        const key = unit.toLowerCase().replace(/s$/, '');
        if (!reasonableCount(number) || durations.has(key) && durations.get(key) !== number) issues.duration = 'Use one positive duration in days or nights.';
        else durations.set(key, number);
      }
      for (const [, raw, unit] of travelersFound) {
        const number = count(raw);
        const key = /^(?:adults?)/i.test(unit) ? 'adult' : /^(?:child|kids?)/i.test(unit) ? 'child' : /^(?:infants?|bab)/i.test(unit) ? 'infant' : 'total';
        if (!reasonableCount(number) || people.has(key) && people.get(key) !== number) issues.travelers = 'Use one positive whole-number traveler count.';
        else people.set(key, number);
      }
      for (const [, size, ofUs] of value.matchAll(groupPattern)) {
        const number = count(size ?? ofUs);
        if (!reasonableCount(number) || people.has('total') && people.get('total') !== number) issues.travelers = 'Use one total traveler count.';
        else people.set('total', number);
      }
      if (/\b(?:solo|just me|on my own)\b/i.test(value)) solo = true;
    }

    const bare = numberOnly.exec(value);
    if (bare && field === 'duration') durations.set('day', count(bare[1]));
    else if (bare && field === 'travelers') people.set('total', count(bare[1]));
    else if (bare && !field) bareCounts.push(count(bare[1]));

    if (!isMoney) {
      if (/\b(?:all[ -]in|everything (?:is )?included|all (?:the )?(?:trip |travel )?costs)\b/i.test(value) && !/\bnot\b/i.test(value)) allIn = true;
      const excludes = /\b(?:except(?: for)?|exclud(?:ing|es?)|doesn['’]t include|without|no)\s+(.+)$/i.exec(value);
      const separate = /^(.+?)\s+(?:is|are)\s+(?:separate|outside (?:the |my |our )?(?:budget|cap))$/i.exec(value);
      if (excludes || separate) for (const name of scopeNames((excludes ?? separate)![1], true)) excluded.add(name);
      const scopeStart = /\b(?:covers|includes|pays for|cap for|budget for)\s+(?:only |just )?(.+)$/i.exec(value);
      const scopeValue = separate ? '' : (scopeStart?.[1] ?? value).split(/(?:^|\s+)(?:except(?: for)?|exclud(?:ing|es?)|without|no)\s+/i)[0];
      for (const name of scopeNames(scopeValue, Boolean(scopeStart || field === 'scope'))) included.add(name);
    }
    if (!field && !explicitOrigin && !isMoney && !timing && !bare && !scopeNames(value, false).length && !deferField(value, expected)) {
      const name = cityName(value);
      if (name) looseCities.push(name);
      else if (expected === 'origin' && /\bor\b/i.test(value) && /\p{L}/u.test(value)) issues.origin = 'Use one departure city.';
    }
  }

  const details: TripIntakeDetails = {};
  if (origins.size > 1) issues.origin = 'Use one departure city.';
  else if (origins.size === 1) details.origin = [...origins][0];
  else if (looseCities.length === 1 && (expected === 'origin' || parts.length > 1 && times.size > 0 && (included.size > 0 || people.size > 0 || bareCounts.length > 0))) details.origin = looseCities[0];
  else if (looseCities.length > 1 && expected === 'origin') issues.origin = 'Use one departure city.';
  if (times.size > 1) issues.timing = 'Which one date or month should I use?';
  else if (times.size === 1) details.timing = [...times][0];

  if (solo && !people.has('total')) people.set('total', 1);
  const bundled = parts.length > 1 && times.size > 0 && (included.size > 0 || details.origin);
  if (bareCounts.length > 1 && (expected === 'travelers' || expected === 'duration' || bundled)) {
    const field = expected === 'duration' ? 'duration' : 'travelers';
    issues[field] = field === 'duration' ? 'Use one duration in days or nights.' : 'Use one traveler count.';
  } else if (bareCounts.length === 1) {
    if (!people.size && (expected === 'travelers' || bundled)) people.set('total', bareCounts[0]);
    else if (expected === 'duration' && !durations.size) durations.set('day', bareCounts[0]);
  }
  const dayCount = durations.get('day');
  const nightCount = durations.get('night');
  if ([...durations.values()].some(value => !reasonableCount(value)) ||
      (dayCount !== undefined && nightCount !== undefined && nightCount !== dayCount && nightCount !== dayCount - 1) ||
      (durations.has('week') && durations.size > 1)) issues.duration = 'Use one duration, such as 6 days or 5 nights.';
  else if (durations.size) details.duration = [...durations].map(([unit, number]) => number + ' ' + unit + (number === 1 ? '' : 's')).join(' / ');

  const members = (people.get('adult') ?? 0) + (people.get('child') ?? 0) + (people.get('infant') ?? 0);
  const party = people.get('total') ?? members;
  if (people.size && (!reasonableCount(party) || members > 0 && people.has('total') && members !== party || solo && party !== 1)) {
    issues.travelers = 'Use one total traveler count, including anyone whose costs this budget covers.';
  } else if (people.size) details.travelers = party;

  let scope: TripIntake['scope'];
  if ([...included].some(name => excluded.has(name))) issues.scope = 'Tell me whether that cost belongs inside or outside this cap.';
  else if (allIn || excluded.size && !included.size) scope = { mode: excluded.size ? 'exclude' : 'all', categories: [...excluded] };
  else if (included.size) scope = { mode: 'include', categories: [...included], ...(excluded.size ? { excluded: [...excluded] } : {}) };
  const issueField = fields.find(field => issues[field]);
  for (const field of fields) if (issues[field] && field !== 'scope') delete details[field];
  const defer = deferField(text, expected);
  if (!Object.keys(details).length && !scope && !issueField && !defer) return null;
  return { details, ...(scope ? { scope } : {}), ...(defer ? { defer } : {}),
    ...(issueField ? { issue: { field: issueField, prompt: issues[issueField]! } } : {}) };
}
