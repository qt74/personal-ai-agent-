import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MODE_PROFILES, clampTier } from '@ai-os/shared';
import { complexityScore, systemPromptFor, tierForTask } from '../dist/core/router.js';
import { matchRule } from '../dist/core/rules.js';
import { fakeTask } from './helpers.ts';

describe('complexity scoring', () => {
  test('routine work scores below judgement work', () => {
    const routine = complexityScore(fakeTask({ title: 'List my unread mail', employeeId: 'email-manager' }));
    const judgement = complexityScore(
      fakeTask({ title: 'Compare the two strategies and recommend one', employeeId: 'strategy-analyst' }),
    );
    assert.ok(routine < judgement, `${routine} should be below ${judgement}`);
  });

  test('the score stays within 0..1 however extreme the input', () => {
    const huge = fakeTask({
      title: 'strategy decision risk trade-off evaluate critique'.repeat(40),
      priority: 1,
      employeeId: 'chief-of-staff',
    });
    const score = complexityScore(huge);
    assert.ok(score >= 0 && score <= 1, `out of range: ${score}`);
  });

  test('Arabic judgement wording is scored like its English equivalent', () => {
    const ar = complexityScore(fakeTask({ title: 'قارن الخيارين وأعطني توصية' }));
    const plain = complexityScore(fakeTask({ title: 'رتب الملفات' }));
    assert.ok(ar > plain, 'Arabic strategic wording must raise the score');
  });

  test('a longer brief raises the score', () => {
    const short = complexityScore(fakeTask({ title: 'Draft a note' }));
    const long = complexityScore(fakeTask({ title: 'Draft a note', brief: 'x'.repeat(400) }));
    assert.ok(long > short);
  });
});

describe('tier selection', () => {
  test('ECO mode can never reach the deep tier', () => {
    // Cost discipline is a hard ceiling, not a preference.
    for (const tier of ['nano', 'standard', 'deep'] as const) {
      assert.notEqual(clampTier(tier, 'eco'), 'deep');
    }
  });

  test('trivial work stays on the cheapest tier whoever owns it', () => {
    const tier = tierForTask(fakeTask({ title: 'Count my unread mail', employeeId: 'strategy-analyst' }));
    assert.equal(tier, 'nano');
  });

  test('every mode profile declares what it changes, in both languages', () => {
    for (const profile of Object.values(MODE_PROFILES)) {
      assert.ok(profile.description.en.length > 0, `${profile.mode} has no English description`);
      assert.ok(profile.description.ar.length > 0, `${profile.mode} has no Arabic description`);
    }
  });
});

describe('prompt caching', () => {
  test('the system prompt is byte-identical between calls', () => {
    // If anything volatile (a clock, a counter, a task id) leaks into the
    // prefix, every call pays full input price instead of hitting the cache.
    const task = fakeTask({ employeeId: 'research-analyst', title: 'Look into the venue options' });
    const first = systemPromptFor(task);
    const second = systemPromptFor({ ...task, id: 'task_different', title: 'Something else' });
    assert.equal(first, second);
  });

  test('different employees get different prompts', () => {
    const a = systemPromptFor(fakeTask({ employeeId: 'research-analyst' }));
    const b = systemPromptFor(fakeTask({ employeeId: 'finance-organizer' }));
    assert.notEqual(a, b);
  });
});

describe('the rule engine runs before any model', () => {
  test('a day plan is handled by a rule, so it costs nothing', () => {
    const rule = matchRule(fakeTask({ title: 'Plan my day', employeeId: 'daily-planner' }));
    assert.ok(rule, 'a plain day plan must match a rule');
  });

  test('a balanced plan for tomorrow is still a rule, not a model call', () => {
    // Regression: this phrasing used to miss the rule and escalate.
    const rule = matchRule(fakeTask({ title: 'Give me a balanced plan for tomorrow', employeeId: 'daily-planner' }));
    assert.ok(rule, 'the common phrasing must stay token-free');
  });

  test('open-ended judgement does not match a rule', () => {
    const rule = matchRule(
      fakeTask({ title: 'What should our positioning be against the new entrant?', employeeId: 'strategy-analyst' }),
    );
    assert.equal(rule, null);
  });
});
