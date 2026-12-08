import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDayPlan,
  classifyMail,
  daysUntil,
  formatPlan,
  minutesToClock,
} from '../dist/core/rules.js';

describe('clock arithmetic', () => {
  test('formats minutes from midnight as 24-hour time', () => {
    assert.equal(minutesToClock(0), '00:00');
    assert.equal(minutesToClock(7 * 60 + 5), '07:05');
    assert.equal(minutesToClock(23 * 60 + 59), '23:59');
  });

  test('counts whole days to a deadline', () => {
    const from = new Date('2026-12-08T09:00:00.000Z');
    assert.equal(daysUntil('2026-12-08T23:00:00.000Z', from), 0);
    assert.equal(daysUntil('2026-12-11T09:00:00.000Z', from), 3);
  });

  test('a passed deadline is negative, not clamped to zero', () => {
    const from = new Date('2026-12-08T09:00:00.000Z');
    assert.ok(daysUntil('2026-12-05T09:00:00.000Z', from) < 0);
  });
});

describe('mail triage', () => {
  const mail = (subject: string, extra = {}) => ({
    id: 'm1',
    from: 'someone@example.com',
    subject,
    ...extra,
  });

  test('a known scam pattern is spam, and confidently so', () => {
    const r = classifyMail(mail('You have won an unclaimed inheritance'));
    assert.equal(r.verdict, 'spam');
    assert.equal(r.confident, true);
  });

  test('a commitment reaches the CEO even when it looks like a bulk send', () => {
    const r = classifyMail(mail('Invoice 4471 — payment due Thursday', { listUnsubscribe: true }));
    assert.equal(r.verdict, 'needs_you');
  });

  test('an Arabic deadline is recognised as needing the CEO', () => {
    const r = classifyMail(mail('تذكير: موعد نهائي لتسليم المشروع'));
    assert.equal(r.verdict, 'needs_you');
  });

  test('a newsletter is promotional, never deleted', () => {
    const r = classifyMail(mail('Weekly digest — unsubscribe any time'));
    assert.equal(r.verdict, 'promotional');
    assert.notEqual(r.verdict, 'spam');
  });

  test('anything unrecognised is surfaced, not hidden', () => {
    const r = classifyMail(mail('Quick question about Saturday'));
    assert.notEqual(r.verdict, 'spam');
  });

  test('both languages are given for the reason', () => {
    const r = classifyMail(mail('You have won a prize'));
    assert.ok(r.reason.en.length > 0);
    assert.ok(r.reason.ar.length > 0);
  });
});

describe('day planner', () => {
  const lecture = { title: 'Lecture', start: 9 * 60, end: 11 * 60 };

  test('fixed events survive into the plan unchanged', () => {
    const { plan } = buildDayPlan([lecture]);
    const kept = plan.find((p) => p.title === 'Lecture');
    assert.ok(kept, 'the lecture should still be in the plan');
    assert.equal(kept.start, 9 * 60);
    assert.equal(kept.end, 11 * 60);
  });

  test('overlapping fixed events are reported as clashes, not silently dropped', () => {
    const { clashes } = buildDayPlan([lecture, { title: 'Dentist', start: 10 * 60, end: 11 * 60 }]);
    assert.ok(clashes.length > 0, 'an overlap must be surfaced to the CEO');
  });

  test('suggested focus time is capped rather than filling the whole day', () => {
    const { focusMinutes, freeMinutes } = buildDayPlan([], { maxFocusMinutes: 180 });
    assert.ok(focusMinutes <= 180, `focus ${focusMinutes} should not exceed the cap`);
    assert.ok(freeMinutes > 0, 'a plan must leave real slack');
  });

  test('the plan never runs before waking or past bedtime', () => {
    const { plan } = buildDayPlan([], { wakeMinutes: 8 * 60, sleepMinutes: 22 * 60 });
    for (const item of plan) {
      assert.ok(item.start >= 8 * 60, `${item.title} starts before wake`);
      assert.ok(item.end <= 22 * 60, `${item.title} ends after bedtime`);
    }
  });

  test('blocks are returned in chronological order', () => {
    const { plan } = buildDayPlan([lecture, { title: 'Gym', start: 18 * 60, end: 19 * 60 }]);
    for (let i = 1; i < plan.length; i += 1) {
      assert.ok(plan[i]!.start >= plan[i - 1]!.start, 'plan must be sorted by start time');
    }
  });

  test('formatting produces one readable line per block', () => {
    const { plan } = buildDayPlan([lecture]);
    const lines = formatPlan(plan).trim().split('\n');
    assert.equal(lines.length, plan.length);
    assert.match(lines[0]!, /\d{2}:\d{2}/);
  });
});
