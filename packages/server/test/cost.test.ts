import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  budgetStatus,
  canSpend,
  recordModelCall,
  recordZeroTokenOp,
} from '../dist/core/cost.js';

describe('the cost ledger records what actually happened', () => {
  test('a model call adds measured spend and measured tokens', () => {
    const before = budgetStatus();
    recordModelCall({
      employeeId: 'research-analyst',
      taskId: 'task_cost_test',
      tier: 'nano',
      model: 'test-model',
      tokensIn: 1000,
      tokensOut: 500,
      cachedIn: 0,
    });
    const after = budgetStatus();
    assert.ok(after.spentTodayUsd > before.spentTodayUsd, 'spend must rise');
    assert.equal(after.tokensInToday, before.tokensInToday + 1000);
    assert.equal(after.tokensOutToday, before.tokensOutToday + 500);
    assert.equal(after.modelOps, before.modelOps + 1);
  });

  test('a zero-token operation adds no spend at all', () => {
    const before = budgetStatus();
    recordZeroTokenOp('standard');
    const after = budgetStatus();
    assert.equal(after.spentTodayUsd, before.spentTodayUsd, 'a rule result must cost nothing');
    assert.equal(after.zeroTokenOps, before.zeroTokenOps + 1);
  });
});

describe('savings are never presented as money that was saved', () => {
  test('avoided cost is kept separate from measured spend', () => {
    const b = budgetStatus();
    assert.ok('estimatedAvoidedUsd' in b);
    assert.ok('spentTodayUsd' in b);
    assert.notEqual(
      Object.keys(b).find((k) => k === 'avoidedUsd'),
      'avoidedUsd',
      'there must be no field claiming avoided cost as fact',
    );
  });

  test('the estimate carries its own stated basis, in both languages', () => {
    const b = budgetStatus();
    assert.match(b.avoidedBasis.en, /[Ee]stimate only/);
    assert.match(b.avoidedBasis.en, /[Nn]ot measured spend/);
    assert.ok(b.avoidedBasis.ar.includes('تقدير'));
  });

  test('a zero-token operation raises only the estimate, not the ledger', () => {
    const before = budgetStatus();
    recordZeroTokenOp('deep');
    const after = budgetStatus();
    assert.ok(after.estimatedAvoidedUsd > before.estimatedAvoidedUsd);
    assert.equal(after.spentTodayUsd, before.spentTodayUsd);
  });
});

describe('spending caps', () => {
  test('an employee at its own daily cap is refused', () => {
    const d = canSpend({
      employeeId: 'research-analyst',
      employeeDailyCapUsd: 0,
      estimatedUsd: 0.01,
    });
    assert.equal(d.ok, false);
    assert.ok(d.reason?.en.includes('daily cap'));
  });

  test('a task at the per-task ceiling is refused', () => {
    const d = canSpend({
      employeeId: 'research-analyst',
      employeeDailyCapUsd: 100,
      taskSpentUsd: 10_000,
      estimatedUsd: 0.01,
    });
    assert.equal(d.ok, false);
    assert.ok(d.reason?.en.includes('per-task ceiling'));
  });

  test('a refusal always explains itself in both languages', () => {
    const d = canSpend({ employeeId: 'research-analyst', employeeDailyCapUsd: 0, estimatedUsd: 1 });
    assert.ok(d.reason);
    assert.ok(d.reason.en.length > 0 && d.reason.ar.length > 0);
  });

  test('an ordinary small call within caps is allowed', () => {
    const d = canSpend({
      employeeId: 'research-analyst',
      employeeDailyCapUsd: 100,
      taskSpentUsd: 0,
      estimatedUsd: 0.0001,
    });
    assert.equal(d.ok, true);
  });
});
