import type { ApprovalRisk, Bilingual, SkillCandidate } from '@ai-os/shared';
import { getDb, nowIso, parseJson } from '../db/index.js';
import { audit } from './audit.js';
import { publish, recordActivity } from './bus.js';
import { requestApproval } from './approvals.js';
import { callConnector } from '../connectors/registry.js';
import { id } from './ids.js';
import { log } from '../logger.js';

/**
 * Skill discovery and secure installation.
 *
 * Nothing found here is ever executed. A candidate is scored against this
 * CEO's real workload, inspected, and then presented for approval. Only after
 * explicit approval is a pinned version recorded as installed.
 */

type Scorecard = SkillCandidate['scorecard'];

function rowToSkill(r: Record<string, any>): SkillCandidate {
  return {
    id: r['id'] as string,
    name: r['name'] as string,
    repo: r['repo'] as string,
    url: r['url'] as string,
    summary: { en: r['summary_en'] as string, ar: r['summary_ar'] as string },
    score: r['score'] as number,
    scorecard: parseJson<Scorecard>(r['scorecard_json'] as string, []),
    requestedPermissions: parseJson<string[]>(r['perms_json'] as string, []),
    findings: parseJson<Bilingual[]>(r['findings_json'] as string, []),
    license: r['license'] as string | null,
    risk: r['risk'] as ApprovalRisk,
    status: r['status'] as SkillCandidate['status'],
    installedVersion: r['installed_version'] as string | null,
    discoveredAt: r['discovered_at'] as string,
  };
}

function save(skill: SkillCandidate): SkillCandidate {
  getDb()
    .prepare(
      `INSERT INTO skills(id, name, repo, url, summary_en, summary_ar, score, scorecard_json,
         perms_json, findings_json, license, risk, status, installed_version, discovered_at)
       VALUES(@id, @name, @repo, @url, @summaryEn, @summaryAr, @score, @scorecardJson,
         @permsJson, @findingsJson, @license, @risk, @status, @installedVersion, @discoveredAt)
       ON CONFLICT(id) DO UPDATE SET
         score = excluded.score, scorecard_json = excluded.scorecard_json,
         findings_json = excluded.findings_json, risk = excluded.risk,
         status = excluded.status, installed_version = excluded.installed_version`,
    )
    .run({
      id: skill.id,
      name: skill.name,
      repo: skill.repo,
      url: skill.url,
      summaryEn: skill.summary.en,
      summaryAr: skill.summary.ar,
      score: skill.score,
      scorecardJson: JSON.stringify(skill.scorecard),
      permsJson: JSON.stringify(skill.requestedPermissions),
      findingsJson: JSON.stringify(skill.findings),
      license: skill.license,
      risk: skill.risk,
      status: skill.status,
      installedVersion: skill.installedVersion,
      discoveredAt: skill.discoveredAt,
    });
  publish({ type: 'skill', data: skill });
  return skill;
}

export function listSkills(): SkillCandidate[] {
  const rows = getDb()
    .prepare(`SELECT * FROM skills ORDER BY score DESC, discovered_at DESC`)
    .all() as Array<Record<string, any>>;
  return rows.map(rowToSkill);
}

export function getSkill(skillId: string): SkillCandidate | null {
  const row = getDb().prepare(`SELECT * FROM skills WHERE id = ?`).get(skillId) as
    | Record<string, any>
    | undefined;
  return row ? rowToSkill(row) : null;
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

/** Raw repository facts a scan returns, from the GitHub API or a manual entry. */
export interface RepoFacts {
  name: string;
  fullName: string;
  url: string;
  description?: string;
  stars?: number;
  /** Days since the last commit. */
  daysSincePush?: number;
  openIssues?: number;
  hasReadme?: boolean;
  hasLicense?: boolean;
  license?: string | null;
  /** Declared permissions or scopes the skill asks for. */
  permissions?: string[];
  /** Number of runtime dependencies. */
  dependencies?: number;
  /** Does it need a paid API to be useful? */
  needsPaidApi?: boolean;
  /** Which of this CEO's workload areas it addresses. */
  relevanceAreas?: string[];
}

const WEIGHTS = {
  relevance: 30,
  maintenance: 15,
  documentation: 10,
  adoption: 10,
  security: 15,
  licensing: 8,
  efficiency: 12,
} as const;

/**
 * Score a candidate. Deliberately weights functional relevance far above
 * popularity: stars alone contribute at most 10 of 100 points.
 */
export function scoreRepo(facts: RepoFacts): { score: number; scorecard: Scorecard; risk: ApprovalRisk } {
  const card: Scorecard = [];
  const push = (
    criterion: Bilingual,
    verdict: Bilingual,
    weight: number,
    fraction: number,
  ): void => {
    card.push({ criterion, verdict, weight, points: Math.round(weight * fraction) });
  };

  const areas = facts.relevanceAreas ?? [];
  push(
    { en: 'Functional relevance', ar: 'الصلة الوظيفية' },
    areas.length
      ? { en: `addresses ${areas.join(', ')}`, ar: `يخدم ${areas.join('، ')}` }
      : { en: 'no clear link to your workload', ar: 'لا صلة واضحة بعملك' },
    WEIGHTS.relevance,
    Math.min(1, areas.length / 2),
  );

  const days = facts.daysSincePush ?? 999;
  push(
    { en: 'Maintenance', ar: 'الصيانة' },
    days <= 30
      ? { en: `last commit ${days}d ago`, ar: `آخر تحديث قبل ${days} يوماً` }
      : days <= 180
        ? { en: `last commit ${days}d ago — slowing`, ar: `آخر تحديث قبل ${days} يوماً — يتباطأ` }
        : { en: `last commit ${days}d ago — likely abandoned`, ar: `آخر تحديث قبل ${days} يوماً — مهجور على الأرجح` },
    WEIGHTS.maintenance,
    days <= 30 ? 1 : days <= 180 ? 0.5 : 0,
  );

  push(
    { en: 'Documentation', ar: 'التوثيق' },
    facts.hasReadme
      ? { en: 'has a README', ar: 'يوجد ملف توثيق' }
      : { en: 'no usable documentation', ar: 'لا توثيق صالح' },
    WEIGHTS.documentation,
    facts.hasReadme ? 1 : 0,
  );

  const stars = facts.stars ?? 0;
  push(
    { en: 'Adoption', ar: 'الانتشار' },
    { en: `${stars} stars (capped contribution)`, ar: `${stars} نجمة (مساهمة محدودة)` },
    WEIGHTS.adoption,
    Math.min(1, Math.log10(stars + 1) / 3),
  );

  const perms = facts.permissions ?? [];
  const broad = perms.filter((p) =>
    /\b(all|full|admin|write:org|delete|shell|exec|filesystem|credentials)\b/i.test(p),
  );
  push(
    { en: 'Security surface', ar: 'المساحة الأمنية' },
    broad.length
      ? { en: `asks for broad access: ${broad.join(', ')}`, ar: `يطلب صلاحيات واسعة: ${broad.join('، ')}` }
      : perms.length
        ? { en: `scoped permissions: ${perms.join(', ')}`, ar: `صلاحيات محددة: ${perms.join('، ')}` }
        : { en: 'no permissions declared', ar: 'لا صلاحيات معلنة' },
    WEIGHTS.security,
    broad.length ? 0 : perms.length ? 0.8 : 0.5,
  );

  push(
    { en: 'Licensing', ar: 'الترخيص' },
    facts.hasLicense
      ? { en: facts.license ?? 'licensed', ar: facts.license ?? 'مرخّص' }
      : { en: 'no licence — cannot be used safely', ar: 'بلا ترخيص — لا يمكن استخدامه بأمان' },
    WEIGHTS.licensing,
    facts.hasLicense ? 1 : 0,
  );

  const deps = facts.dependencies ?? 0;
  push(
    { en: 'Running cost', ar: 'تكلفة التشغيل' },
    facts.needsPaidApi
      ? { en: 'requires a paid API', ar: 'يتطلب واجهة مدفوعة' }
      : { en: `${deps} dependencies, no paid API`, ar: `${deps} اعتمادية، بلا واجهة مدفوعة` },
    WEIGHTS.efficiency,
    facts.needsPaidApi ? 0.3 : deps > 40 ? 0.5 : 1,
  );

  const score = card.reduce((n, c) => n + c.points, 0);
  const risk: ApprovalRisk = broad.length || !facts.hasLicense ? 'high' : perms.length ? 'medium' : 'low';
  return { score, scorecard: card, risk };
}

/** Findings from inspecting a candidate before it is ever offered for install. */
export function inspect(facts: RepoFacts): Bilingual[] {
  const findings: Bilingual[] = [];
  if (!facts.hasLicense) {
    findings.push({
      en: 'No licence file. Using this code may not be legally permitted.',
      ar: 'لا يوجد ملف ترخيص. قد لا يكون استخدام هذا الكود مسموحاً قانونياً.',
    });
  }
  if ((facts.daysSincePush ?? 999) > 365) {
    findings.push({
      en: 'No commit in over a year; security issues are unlikely to be fixed.',
      ar: 'لا تحديثات منذ أكثر من سنة؛ من غير المرجح إصلاح الثغرات.',
    });
  }
  for (const p of facts.permissions ?? []) {
    if (/\b(shell|exec|filesystem|credentials|all)\b/i.test(p)) {
      findings.push({
        en: `Requests "${p}" — broad access that this office does not grant by default.`,
        ar: `يطلب «${p}» — صلاحية واسعة لا يمنحها هذا المكتب افتراضياً.`,
      });
    }
  }
  if ((facts.dependencies ?? 0) > 40) {
    findings.push({
      en: `${facts.dependencies} runtime dependencies — a large supply-chain surface.`,
      ar: `${facts.dependencies} اعتمادية تشغيل — مساحة واسعة لسلسلة التوريد.`,
    });
  }
  if (!findings.length) {
    findings.push({
      en: 'No blocking issues found in the metadata inspection.',
      ar: 'لم يُعثر على مشكلات مانعة في فحص البيانات الوصفية.',
    });
  }
  return findings;
}

export function registerCandidate(facts: RepoFacts): SkillCandidate {
  const { score, scorecard, risk } = scoreRepo(facts);
  const candidate: SkillCandidate = {
    id: `skill_${facts.fullName.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`,
    name: facts.name,
    repo: facts.fullName,
    url: facts.url,
    summary: {
      en: facts.description ?? 'No description provided by the repository.',
      ar: facts.description ?? 'لا يوجد وصف في المستودع.',
    },
    score,
    scorecard,
    requestedPermissions: facts.permissions ?? [],
    findings: inspect(facts),
    license: facts.license ?? null,
    risk,
    status: 'discovered',
    installedVersion: null,
    discoveredAt: nowIso(),
  };
  save(candidate);
  recordActivity({
    kind: 'skill.discovered',
    employeeId: 'innovation-manager',
    text: {
      en: `Found "${candidate.name}" (${candidate.score}/100). Nothing installed — review it when you like.`,
      ar: `عُثر على «${candidate.name}» (${candidate.score}/100). لم يُركّب شيء — راجعه متى شئت.`,
    },
    path: 'rule',
  });
  return candidate;
}

/**
 * Run a discovery scan. Uses the GitHub connector when it is live; with no
 * credential it reports that plainly rather than inventing repositories.
 */
export async function scanForSkills(query = 'claude skill mcp server'): Promise<SkillCandidate[]> {
  try {
    const found = (await callConnector({
      employeeId: 'innovation-manager',
      connectorId: 'github',
      capability: 'search_skills',
      params: { query },
    })) as RepoFacts[];

    if (!Array.isArray(found) || !found.length) {
      recordActivity({
        kind: 'skill.discovered',
        employeeId: 'innovation-manager',
        text: {
          en: 'Skill scan ran but found no candidates. Connect GitHub for live discovery.',
          ar: 'تم تشغيل البحث دون نتائج. اربط GitHub للاكتشاف الفعلي.',
        },
        path: 'connector',
      });
      return [];
    }
    return found.map(registerCandidate);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn('skill scan unavailable', message);
    recordActivity({
      kind: 'skill.discovered',
      employeeId: 'innovation-manager',
      text: {
        en: `Skill scan could not run: ${message}`,
        ar: `تعذّر تشغيل البحث عن المهارات: ${message}`,
      },
      path: 'system',
    });
    return [];
  }
}

/** Ask for approval to install. Nothing is fetched or executed before this. */
export function proposeInstall(skillId: string): SkillCandidate | null {
  const skill = getSkill(skillId);
  if (!skill) return null;

  requestApproval({
    employeeId: 'security-officer',
    action: `skill.install:${skill.repo}`,
    summary: {
      en: `Install "${skill.name}" from ${skill.repo} (score ${skill.score}/100, risk ${skill.risk})`,
      ar: `تركيب «${skill.name}» من ${skill.repo} (التقييم ${skill.score}/100، الخطورة ${skill.risk})`,
    },
    details: {
      url: skill.url,
      license: skill.license,
      permissions: skill.requestedPermissions,
      findings: skill.findings.map((f) => f.en),
      note: 'Installation pins the reviewed version and grants only the listed permissions.',
    },
    risk: skill.risk,
    offerStandingRule: false,
    expiresInHours: 168,
  });

  return save({ ...skill, status: 'pending_approval' });
}

/** Record an approved install against a pinned version. */
export function markInstalled(skillId: string, version: string): SkillCandidate | null {
  const skill = getSkill(skillId);
  if (!skill) return null;
  audit('ceo', 'skill.installed', skill.repo, { version, permissions: skill.requestedPermissions });
  return save({ ...skill, status: 'installed', installedVersion: version });
}

export function rollbackSkill(skillId: string): SkillCandidate | null {
  const skill = getSkill(skillId);
  if (!skill) return null;
  audit('ceo', 'skill.rolled_back', skill.repo, { from: skill.installedVersion });
  return save({ ...skill, status: 'rolled_back', installedVersion: null });
}

export function rejectSkill(skillId: string): SkillCandidate | null {
  const skill = getSkill(skillId);
  if (!skill) return null;
  audit('ceo', 'skill.rejected', skill.repo);
  return save({ ...skill, status: 'rejected' });
}

/** Seed identifier used to avoid re-researching an unchanged repository. */
export function alreadyKnown(fullName: string): boolean {
  return Boolean(getSkill(`skill_${fullName.replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`));
}
