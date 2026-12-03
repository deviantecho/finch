import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === './finance' ? specifier + '.ts' : specifier, context);
  },
});

const { parseTripIntake, nextTripIntakeField, tripIntakeQuestion, isBareTripIntakeNumber } = await import('./trip-intake.ts');

test('reads the exact Malaysia answer and asks only for missing duration', () => {
  const result = parseTripIntake('delhi, in jan, 1, flight tickets going and back, stay, food, tourism', 'origin');
  assert.deepEqual(result, {
    details: { origin: 'Delhi', timing: 'January', travelers: 1 },
    scope: { mode: 'include', categories: ['transport', 'stay', 'meals', 'activities'] },
  });
  const next = nextTripIntakeField(result.details, Boolean(result.scope));
  assert.equal(next, 'duration');
  assert.match(tripIntakeQuestion(next), /days or nights/);
  assert.deepEqual(parseTripIntake('delhi,in jan,1,flight tickets going and back,stay,food,tourism', 'origin'), result);
});

test('reads reordered labels, natural phrases, and non-ASCII city names', () => {
  assert.deepEqual(parseTripIntake('travelers: 2\nduration: five nights\nfrom: São Paulo\nwhen: February 2027\ncovers: airfare + stay + meals'), {
    details: { origin: 'São Paulo', timing: 'February 2027', duration: '5 nights', travelers: 2 },
    scope: { mode: 'include', categories: ['transport', 'stay', 'meals'] },
  });
  const natural = parseTripIntake('Flying from New Delhi in Jan, just me, return flights and hotels; food and sightseeing');
  assert.deepEqual(natural.details, { origin: 'New Delhi', timing: 'January', travelers: 1 });
  assert.deepEqual(natural.scope.categories, ['transport', 'stay', 'meals', 'activities']);
});

test('parses corrections, explicit scope, and a starting request without swallowing a fresh trip', () => {
  assert.deepEqual(parseTripIntake('Actually, from Mumbai in February'), { details: { origin: 'Mumbai', timing: 'February' } });
  assert.deepEqual(parseTripIntake('the cap only covers flights, stay, food, tourism', 'scope')?.scope, {
    mode: 'include', categories: ['transport', 'stay', 'meals', 'activities'],
  });
  assert.deepEqual(parseTripIntake('all-in except insurance and visa')?.scope, { mode: 'exclude', categories: ['entry', 'insurance'] });
  const newTrip = 'Plan a trip to Malaysia from Delhi for 5 nights';
  assert.equal(parseTripIntake(newTrip, 'scope'), null);
  assert.deepEqual(parseTripIntake(newTrip, undefined, true), { details: { origin: 'Delhi', duration: '5 nights' } });
});

test('clarifies conflicting counts, dates, origins, and budget scope without losing other facts', () => {
  assert.equal(parseTripIntake('5 days and 6 nights')?.issue.field, 'duration');
  assert.equal(parseTripIntake('5 or 7 days')?.issue.field, 'duration');
  assert.equal(parseTripIntake('1 or 2 travelers')?.issue.field, 'travelers');
  assert.equal(parseTripIntake('travelers: -2')?.issue.field, 'travelers');
  assert.equal(parseTripIntake('Delhi or Mumbai', 'origin')?.issue.field, 'origin');
  const mixed = parseTripIntake('From Delhi, in 2027-02-29, 3 people');
  assert.equal(mixed.issue.field, 'timing');
  assert.deepEqual(mixed.details, { origin: 'Delhi', travelers: 3 });
  assert.equal(parseTripIntake('01/02/2027', 'timing')?.issue.field, 'timing');
  assert.equal(parseTripIntake('January or February')?.issue.field, 'timing');
  assert.equal(parseTripIntake('flights; excluding flights')?.issue.field, 'scope');
  assert.equal(parseTripIntake('June 31')?.issue.field, 'timing');
});

test('records fixed ranges, compatible nights, and a combined traveler count', () => {
  assert.deepEqual(parseTripIntake('2027-01-12 to 2027-01-18', 'timing'), { details: { timing: '2027-01-12 to 2027-01-18' } });
  assert.deepEqual(parseTripIntake('January 12–18 2027'), { details: { timing: 'January 12–18 2027' } });
  assert.deepEqual(parseTripIntake('Jan 28 to Feb 3'), { details: { timing: 'January 28 to February 3' } });
  assert.deepEqual(parseTripIntake('Travel dates: January 15, 2027'), { details: { timing: 'January 15 2027' } });
  assert.deepEqual(parseTripIntake('Actually, not in January, March'), { details: { timing: 'March' } });
  assert.deepEqual(parseTripIntake('six days and five nights; two adults and one child'), { details: { duration: '6 days / 5 nights', travelers: 3 } });
  assert.deepEqual(parseTripIntake('one adult, one child, one infant; 3 of us'), { details: { travelers: 3 } });
});

test('only admits a bare number for the requested count or a stronger bundle', () => {
  assert.equal(parseTripIntake('1'), null);
  assert.equal(parseTripIntake('1', 'origin'), null);
  assert.equal(parseTripIntake('1 lakh', 'travelers'), null);
  assert.equal(parseTripIntake('₹50,000', 'duration'), null);
  assert.deepEqual(parseTripIntake('1', 'travelers'), { details: { travelers: 1 } });
  assert.deepEqual(parseTripIntake('1', 'duration'), { details: { duration: '1 day' } });
  assert.equal(parseTripIntake('0', 'duration').issue.field, 'duration');
  assert.equal(parseTripIntake('2.5', 'travelers').issue.field, 'travelers');
  assert.equal(isBareTripIntakeNumber('2'), true);
  assert.equal(isBareTripIntakeNumber('₹2'), false);
});

test('does not let quote questions or unrelated ledger requests become trip details', () => {
  for (const text of [
    'Flights cost ₹12,000',
    'Hotel ₹1,200 per night',
    'From Delhi to Mumbai hotel prices?',
    'What did I spend in Jan for 2 people?',
    'Log ₹12,000 for flights from Delhi in Jan',
    'What is left in my monthly budget?',
    'Thanks',
  ]) assert.equal(parseTripIntake(text, 'origin'), null, text);
});

test('allows an unknown detail to be deferred and later supplied', () => {
  assert.deepEqual(parseTripIntake('Dates are flexible', 'timing'), { details: {}, defer: 'timing' });
  assert.deepEqual(parseTripIntake('I don’t know how long', 'duration'), { details: {}, defer: 'duration' });
  assert.deepEqual(parseTripIntake('not sure', 'duration'), { details: {}, defer: 'duration' });
  assert.deepEqual(parseTripIntake('Dates: flexible', 'timing'), { details: {}, defer: 'timing' });
  assert.equal(nextTripIntakeField({ origin: 'Delhi' }, false, ['timing', 'duration']), 'travelers');
  assert.deepEqual(parseTripIntake('January'), { details: { timing: 'January' } });
});
