import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { DEPARTMENTS } from '@ai-os/shared';
import { seedEmployees } from '../dist/core/employees.js';
import { routeToEmployee } from '../dist/core/tasks.js';
import {
  archiveEmployee,
  createEmployee,
  moveEmployee,
  resetDesks,
  roomAt,
  roster,
} from '../dist/core/roster.js';

before(() => {
  seedEmployees();
});

describe('the founding roster', () => {
  test('all eighteen employees are present', () => {
    assert.equal(roster().length, 18);
  });

  test('the three renamed employees carry their new names', () => {
    const byId = new Map(roster().map((e) => [e.id, e]));
    assert.equal(byId.get('business-manager')?.name.ar, 'المها');
    assert.equal(byId.get('creative-director')?.name.ar, 'هيا');
    assert.equal(byId.get('qa-manager')?.name.ar, 'فجر');
  });

  test('every employee sits inside a real room', () => {
    for (const e of roster()) {
      const room = roomAt(e.desk.x, e.desk.y);
      assert.ok(room, `${e.id} is not inside any room`);
      assert.equal(room.id, e.department, `${e.id} sits in the wrong room`);
    }
  });

  test('every employee has both names and both role labels', () => {
    for (const e of roster()) {
      assert.ok(e.name.en && e.name.ar, `${e.id} is missing a name`);
      assert.ok(e.role.en && e.role.ar, `${e.id} is missing a role`);
    }
  });

  test('every department id in the roster is a real department', () => {
    const ids = new Set(DEPARTMENTS.map((d) => d.id));
    for (const e of roster()) assert.ok(ids.has(e.department), `${e.department} is not a department`);
  });
});

describe('keyword routing costs nothing and lands somewhere sensible', () => {
  const cases: Array<[string, string]> = [
    ['Plan my day', 'daily-planner'],
    ['Give me a balanced plan for tomorrow', 'daily-planner'],
    ['Clear my inbox', 'email-manager'],
    ['What did I spend on models this month?', 'cost-manager'],
  ];

  for (const [text, expected] of cases) {
    test(`"${text}" routes to ${expected}`, () => {
      assert.equal(routeToEmployee(text), expected);
    });
  }

  test('unrecognised work falls to the Chief of Staff, by mandate', () => {
    assert.equal(routeToEmployee('zzzz qqqq'), 'chief-of-staff');
  });

  test('naming someone directly overrides the keywords', () => {
    assert.equal(routeToEmployee('Fajr, take a look at the inbox rules'), 'qa-manager');
  });
});

describe('hiring, moving and retiring', () => {
  test('a desk move is clamped inside the room it was dropped in', () => {
    const moved = moveEmployee('research-analyst', 9_999, 9_999);
    const room = roomAt(moved.desk.x, moved.desk.y);
    assert.ok(room, 'a move must always land inside a room');
    assert.equal(moved.department, room.id);
  });

  test('a move survives being read back from the database', () => {
    moveEmployee('research-analyst', 200, 900);
    const stored = roster().find((e) => e.id === 'research-analyst');
    assert.ok(stored);
    const fresh = roomAt(stored.desk.x, stored.desk.y);
    assert.equal(stored.department, fresh?.id);
  });

  test('resetting the layout puts everyone back in their own department', () => {
    resetDesks();
    const analyst = roster().find((e) => e.id === 'research-analyst');
    assert.equal(analyst?.department, 'research');
  });

  test('a built-in employee cannot be retired', () => {
    assert.throws(() => archiveEmployee('chief-of-staff'));
    assert.equal(roster().length, 18);
  });

  test('an employee hired at runtime joins the roster and can be retired again', () => {
    const hired = createEmployee(
      {
        name: { en: 'Test Hire', ar: 'موظف اختبار' },
        role: { en: 'Test Role', ar: 'دور اختبار' },
        department: 'operations',
        defaultTier: 'nano',
        permissionLevel: 'read_only',
        mandate: { en: 'Exists only for the test suite.', ar: 'موجود لغرض الاختبار فقط.' },
        personality: { en: 'Brief.', ar: 'مختصر.' },
        skills: ['test-only-keyword'],
        connectors: [],
        maxTokensPerTask: 1000,
        dailyCostCapUsd: 0.05,
      },
      0.05,
    );
    assert.equal(roster().length, 19);
    assert.equal(routeToEmployee('please handle the test-only-keyword'), hired.id);

    archiveEmployee(hired.id);
    assert.equal(roster().length, 18);
  });
});
