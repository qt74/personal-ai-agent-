import type { ArabicVariant, Bilingual, EmployeeState, Locale, TaskStatus } from './types.js';

/** Resolve a bilingual string. `ar-QA` prefers Qatari phrasing when provided. */
export function t(value: Bilingual, locale: Locale, variant: ArabicVariant = 'ar'): string {
  if (locale !== 'ar') return value.en;
  return variant === 'ar-QA' ? (value.arQA ?? value.ar) : value.ar;
}

export function bi(en: string, ar: string, arQA?: string): Bilingual {
  return arQA === undefined ? { en, ar } : { en, ar, arQA };
}

export const DIRECTION: Record<Locale, 'ltr' | 'rtl'> = { en: 'ltr', ar: 'rtl' };

export const STATE_LABELS: Record<EmployeeState, Bilingual> = {
  offline: bi('Offline', 'غير متصل'),
  disabled: bi('Disabled', 'معطّل'),
  paused: bi('Paused', 'متوقف مؤقتاً'),
  idle: bi('Idle', 'متفرّغ', 'فاضي'),
  scheduled: bi('Scheduled', 'مجدول'),
  working: bi('Working', 'يعمل'),
  researching: bi('Researching', 'يبحث'),
  designing: bi('Designing', 'يصمّم'),
  analyzing: bi('Analyzing', 'يحلّل'),
  collaborating: bi('Collaborating', 'يتعاون'),
  awaiting_approval: bi('Waiting for approval', 'بانتظار الموافقة'),
  completed: bi('Completed', 'أنجز'),
  error: bi('Error', 'خطأ'),
};

export const TASK_STATUS_LABELS: Record<TaskStatus, Bilingual> = {
  queued: bi('Queued', 'في الانتظار'),
  scheduled: bi('Scheduled', 'مجدولة'),
  running: bi('Running', 'قيد التنفيذ'),
  awaiting_approval: bi('Needs your approval', 'بانتظار موافقتك'),
  blocked: bi('Blocked', 'متوقفة'),
  done: bi('Done', 'منجزة'),
  failed: bi('Failed', 'فشلت'),
  cancelled: bi('Cancelled', 'ملغاة'),
};

/** UI strings. Both languages are first-class; Qatari phrasing where it helps. */
export const UI = {
  appName: bi('Personal AI OS', 'نظام الذكاء الشخصي'),
  tagline: bi('My virtual AI company', 'شركتي الذكية الافتراضية'),
  ceo: bi('CEO', 'الرئيس التنفيذي'),

  navOffice: bi('Office', 'المكتب'),
  navTasks: bi('Tasks', 'المهام'),
  navApprovals: bi('Approvals', 'الموافقات'),
  navMemory: bi('Memory', 'الذاكرة'),
  navCost: bi('Cost', 'التكاليف'),
  navConnectors: bi('Integrations', 'التكاملات'),
  navSkills: bi('Skills', 'المهارات'),
  navControl: bi('Mission Control', 'مركز التحكم'),

  activity: bi('Live activity', 'النشاط المباشر'),
  noActivity: bi('The office is quiet.', 'المكتب هادئ.', 'المكتب ساكت.'),
  employees: bi('Employees', 'الموظفون'),
  dragHint: bi(
    'Drag anyone to another desk or another room to move them.',
    'اسحب أي موظف إلى مكتب آخر أو غرفة أخرى لنقله.',
  ),
  resetDesks: bi('Reset layout', 'إعادة التوزيع'),
  movedTo: bi('Moved to', 'نُقل إلى'),
  hire: bi('Create a specialist', 'أنشئ متخصصاً'),
  hireHint: bi(
    'A new employee is a role on the same infrastructure — it costs nothing until you give it work.',
    'الموظف الجديد دور على البنية نفسها — لا يكلّف شيئاً حتى تكلّفه بعمل.',
  ),
  retire: bi('Retire', 'إحالة للتقاعد'),
  retireBuiltIn: bi(
    'Built-in staff can be disabled, but not removed — their history and costs stay attributable.',
    'الموظفون الأساسيون يمكن تعطيلهم لا حذفهم — ليبقى سجلهم وتكاليفهم منسوبة إليهم.',
  ),
  confirmRetire: bi('Retire this employee? Their finished work is kept.', 'إحالة هذا الموظف للتقاعد؟ يُحتفظ بأعماله المنجزة.'),
  department: bi('Department', 'القسم'),
  routingKeywords: bi('Routing keywords', 'كلمات التوجيه'),
  routingHint: bi(
    'Comma-separated. The zero-token router uses these to assign unrouted work.',
    'مفصولة بفواصل. يستخدمها الموجّه بلا رموز لتوزيع العمل غير الموجَّه.',
  ),
  defaultTier: bi('Model floor', 'الحد الأدنى للنموذج'),
  create: bi('Create', 'إنشاء'),
  mandate: bi('Responsibilities', 'المسؤوليات'),
  personality: bi('Working style', 'أسلوب العمل'),
  tools: bi('Tools', 'الأدوات'),
  activeTool: bi('Using', 'يستخدم'),
  currentTask: bi('Current task', 'المهمة الحالية'),
  progress: bi('Progress', 'التقدّم'),
  history: bi('Recent work', 'الأعمال الأخيرة'),
  stats: bi('Performance', 'الأداء'),
  completed: bi('Completed', 'منجزة'),
  failed: bi('Failed', 'فاشلة'),
  permissions: bi('Permission level', 'مستوى الصلاحية'),

  chat: bi('Message', 'محادثة'),
  send: bi('Send', 'إرسال'),
  assignTask: bi('Assign task', 'تكليف بمهمة'),
  taskTitle: bi('What needs doing?', 'ما المطلوب؟', 'شنو المطلوب؟'),
  taskBrief: bi('Detail or constraint (optional)', 'تفاصيل أو قيود (اختياري)'),
  priority: bi('Priority', 'الأولوية'),
  assign: bi('Assign', 'تكليف'),
  autoAssign: bi('Let the Chief of Staff route it', 'دع رئيس الديوان يوزّعها'),
  pause: bi('Pause', 'إيقاف مؤقت'),
  resume: bi('Resume', 'استئناف'),
  cancel: bi('Cancel', 'إلغاء'),
  enable: bi('Enable', 'تفعيل'),
  disable: bi('Disable', 'تعطيل'),
  review: bi('Review', 'مراجعة'),

  approve: bi('Approve', 'موافقة'),
  reject: bi('Reject', 'رفض'),
  noApprovals: bi('Nothing waiting on you.', 'لا شيء بانتظارك.'),
  risk: bi('Risk', 'الخطورة'),
  alsoMakeRule: bi('Remember this as a standing rule', 'اعتبرها قاعدة دائمة'),
  estCost: bi('Estimated cost', 'التكلفة التقديرية'),

  memoryProposed: bi('Proposed — unused until you confirm', 'مقترحة — لا تُستخدم قبل تأكيدك'),
  memoryConfirmed: bi('Confirmed', 'مؤكدة'),
  confirm: bi('Confirm', 'تأكيد'),
  forget: bi('Forget', 'حذف'),
  exportMemory: bi('Export', 'تصدير'),
  noMemories: bi('Nothing learned yet.', 'لم يُتعلّم شيء بعد.'),
  evidence: bi('Evidence', 'الأدلة'),

  mode: bi('Operating mode', 'وضع التشغيل'),
  spentToday: bi('Spent today', 'مصروف اليوم'),
  spentMonth: bi('This month', 'هذا الشهر'),
  tokensIn: bi('Input tokens', 'رموز الإدخال'),
  tokensOut: bi('Output tokens', 'رموز الإخراج'),
  tokensCached: bi('Cached tokens', 'رموز مخزّنة'),
  zeroTokenOps: bi('Zero-token actions', 'إجراءات بلا رموز'),
  modelOps: bi('Model calls', 'نداءات النموذج'),
  cacheHits: bi('Cache hits', 'إصابات التخزين'),
  avoided: bi('Estimated avoided spend', 'الإنفاق المتجنَّب (تقدير)'),
  measured: bi('measured', 'مقيس'),
  estimate: bi('estimate', 'تقدير'),
  dailyLimit: bi('Daily cap', 'الحد اليومي'),
  monthlyLimit: bi('Monthly cap', 'الحد الشهري'),
  throttled: bi('Budget cap reached — model calls paused', 'بلغت الحد — أُوقفت نداءات النموذج'),
  externalCredits: bi('External credits', 'أرصدة خارجية'),
  infraCost: bi('Infrastructure', 'البنية التحتية'),

  connectorNotConfigured: bi('Not configured', 'غير مهيأ'),
  connectorMock: bi('Simulated', 'محاكاة'),
  connectorConnected: bi('Live', 'متصل'),
  connectorNeedsAuth: bi('Needs sign-in', 'يحتاج تسجيل دخول'),
  connectorDisabled: bi('Disabled', 'معطّل'),
  connectorError: bi('Error', 'خطأ'),
  setupNote: bi('To go live', 'للتشغيل الفعلي'),
  addCredential: bi('Add credential', 'أضف بيانات الدخول'),
  capabilities: bi('Capabilities', 'القدرات'),
  tokenFree: bi('token-free', 'بلا رموز'),
  costsCredits: bi('spends credits', 'يستهلك رصيداً'),
  health: bi('Health', 'الحالة'),

  skillScout: bi('Skill discovery', 'اكتشاف المهارات'),
  scanNow: bi('Scan GitHub', 'ابحث في GitHub'),
  install: bi('Install', 'تركيب'),
  installed: bi('Installed', 'مركّبة'),
  rollback: bi('Roll back', 'تراجع'),
  permissionsRequested: bi('Permissions requested', 'الصلاحيات المطلوبة'),
  findings: bi('Inspection findings', 'نتائج الفحص'),
  scorecard: bi('Scorecard', 'بطاقة التقييم'),
  license: bi('License', 'الترخيص'),
  noSkills: bi('No candidates yet — run a scan.', 'لا مرشحين بعد — شغّل البحث.'),

  emergencyStop: bi('Emergency stop', 'إيقاف طارئ'),
  emergencyStopped: bi('Everything is stopped. Nothing will run until you resume.', 'تم إيقاف كل شيء. لن يعمل شيء حتى تستأنف.'),
  resumeAll: bi('Resume everything', 'استئناف الكل'),
  lowResource: bi('Low-resource mode', 'وضع الموارد المنخفضة'),
  desktopOnline: bi('Desktop connected', 'سطح المكتب متصل'),
  desktopOffline: bi('Desktop offline — cloud work continues', 'سطح المكتب غير متصل — العمل السحابي مستمر'),
  queued: bi('Queued for desktop', 'بانتظار سطح المكتب'),
  uptime: bi('Uptime', 'مدة التشغيل'),
  runSchedulerNow: bi('Run scheduler now', 'شغّل المجدول الآن'),

  simulatedBanner: bi(
    'No model key configured. Rules and connectors run for real; anything needing a model is clearly marked simulated.',
    'لا يوجد مفتاح نموذج. القواعد والموصلات تعمل فعلياً؛ وكل ما يحتاج نموذجاً يُوسم بوضوح كمحاكاة.',
  ),
  result: bi('Result', 'النتيجة'),
  sources: bi('Sources', 'المصادر'),
  steps: bi('How it was done', 'طريقة التنفيذ'),
  qa: bi('Quality review', 'مراجعة الجودة'),
  qaPass: bi('No defects found', 'لم تُرصد عيوب'),
  qaConcerns: bi('Concerns', 'ملاحظات'),
  qaFail: bi('Rejected', 'مرفوض'),
  qaBasis: bi(
    'Deterministic checks only — this says no defect of these kinds was detected, not that the content is correct. No tokens used.',
    'فحوص حتمية فقط — هذا يعني عدم رصد عيوب من هذه الأنواع، لا أن المحتوى صحيح. بلا استهلاك رموز.',
  ),
  pathRule: bi('rule engine — no tokens', 'محرك القواعد — بلا رموز'),
  pathCache: bi('cached — no tokens', 'مخزّن — بلا رموز'),
  pathModel: bi('model call', 'نداء نموذج'),
  pathConnector: bi('connector — no tokens', 'موصل — بلا رموز'),
  language: bi('العربية', 'English'),
  close: bi('Close', 'إغلاق'),
  connecting: bi('Connecting…', 'جارٍ الاتصال…'),
  reconnecting: bi('Connection lost — retrying…', 'انقطع الاتصال — إعادة المحاولة…'),
} as const;

export type UIKey = keyof typeof UI;
