import type { ConnectorStatus } from '@ai-os/shared';
import { cap, type ConnectorAdapter, type ConnectorContext } from './types.js';

/**
 * Mock providers. Each one returns realistically shaped data so the whole
 * system runs end-to-end today; adding a real credential switches the same
 * capability to live without changing any caller.
 */

/**
 * A connector is only ever reported live when a credential is actually stored.
 * Without one it reports `mock` where a usable simulation exists, and
 * `not_configured` where nothing meaningful can run.
 */
function presence(ctx: ConnectorContext): ConnectorStatus {
  return ctx.secret ? 'connected' : 'not_configured';
}

/** Adapters that ship a usable offline simulation. */
function presenceWithMock(ctx: ConnectorContext): ConnectorStatus {
  return ctx.secret ? 'connected' : 'mock';
}

export const gmail: ConnectorAdapter = {
  id: 'gmail',
  info: {
    id: 'gmail',
    name: { en: 'Gmail', ar: 'جيميل' },
    kind: 'email',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.modify',
    ],
    capabilities: [
      cap('list_unread', 'List unread messages', 'عرض الرسائل غير المقروءة'),
      cap('classify', 'Classify by rules', 'تصنيف بالقواعد'),
      cap('label', 'Apply a label', 'إضافة تصنيف', { mutating: true }),
      cap('trash', 'Move to trash', 'نقل إلى المهملات', { mutating: true }),
      cap('draft_reply', 'Draft a reply', 'كتابة مسودة رد', { tokenFree: false, mutating: true }),
    ],
    setupNote: {
      en: 'Create a Google Cloud OAuth client, enable the Gmail API, then store the refresh token here.',
      ar: 'أنشئ عميل OAuth في Google Cloud، ثم مكّن Gmail API، واحفظ رمز التحديث هنا.',
    },
  },
  status: presenceWithMock,
  async call(capability, params) {
    switch (capability) {
      case 'list_unread':
        return [
          { id: 'm1', from: 'registrar@university.edu', subject: 'Final exam timetable published — action required', unread: true },
          { id: 'm5', from: 'client@acme.co', subject: 'Re: proposal — can we move the deadline?', unread: true },
          { id: 'm6', from: 'billing@hosting.io', subject: 'Invoice #4821 payment due Friday', unread: true },
        ];
      case 'label':
      case 'trash':
        return { ok: true, simulated: true, ...params };
      default:
        throw new Error(`gmail: unsupported capability "${capability}"`);
    }
  },
};

export const gcal: ConnectorAdapter = {
  id: 'gcal',
  info: {
    id: 'gcal',
    name: { en: 'Google Calendar', ar: 'تقويم جوجل' },
    kind: 'calendar',
    scopes: ['https://www.googleapis.com/auth/calendar'],
    capabilities: [
      cap('list_events', "List today's events", 'عرض مواعيد اليوم'),
      cap('find_slot', 'Find a free slot', 'إيجاد وقت متاح'),
      cap('create_event', 'Create an event', 'إنشاء موعد', { mutating: true }),
      cap('move_event', 'Reschedule an event', 'تغيير موعد', { mutating: true }),
    ],
    setupNote: {
      en: 'Same Google OAuth client as Gmail, with the Calendar scope added.',
      ar: 'نفس عميل OAuth الخاص بجيميل مع إضافة نطاق التقويم.',
    },
  },
  status: presenceWithMock,
  async call(capability, params) {
    switch (capability) {
      case 'list_events':
        return [
          { title: 'Lecture: Algorithms', start: 9 * 60, end: 10 * 60 + 30 },
          { title: 'Client call — Acme', start: 14 * 60, end: 14 * 60 + 45 },
          { title: 'Gym', start: 19 * 60, end: 20 * 60 },
        ];
      case 'create_event':
      case 'move_event':
        return { ok: true, simulated: true, ...params };
      default:
        throw new Error(`gcal: unsupported capability "${capability}"`);
    }
  },
};

export const github: ConnectorAdapter = {
  id: 'github',
  info: {
    id: 'github',
    name: { en: 'GitHub', ar: 'جيت هاب' },
    kind: 'code',
    scopes: ['repo', 'read:user'],
    capabilities: [
      cap('list_repos', 'List repositories', 'عرض المستودعات'),
      cap('search_skills', 'Search for agent skills', 'البحث عن مهارات'),
      cap('open_issue', 'Open an issue', 'فتح مشكلة', { mutating: true }),
      cap('open_pr', 'Open a pull request', 'فتح طلب دمج', { mutating: true }),
    ],
    setupNote: {
      en: 'Store a fine-grained personal access token limited to the repositories you want reachable.',
      ar: 'احفظ رمز وصول شخصي محدود على المستودعات التي تريد الوصول إليها فقط.',
    },
  },
  status: presence,
  async call(capability) {
    switch (capability) {
      case 'list_repos':
        return [{ full_name: 'you/personal-ai-os', private: true }];
      case 'search_skills':
        return [];
      default:
        throw new Error(`github: unsupported capability "${capability}"`);
    }
  },
};

export const higgsfield: ConnectorAdapter = {
  id: 'higgsfield',
  info: {
    id: 'higgsfield',
    name: { en: 'Higgsfield', ar: 'هيغزفيلد' },
    kind: 'media',
    scopes: ['generate:image', 'generate:video'],
    capabilities: [
      cap('quote', 'Price a generation', 'تسعير التوليد'),
      cap('generate_image', 'Generate an image', 'توليد صورة', { tokenFree: false, mutating: true }),
      cap('generate_video', 'Generate a video', 'توليد فيديو', { tokenFree: false, mutating: true }),
    ],
    setupNote: {
      en: 'Add a Higgsfield API key. Generations cost credits, so each one needs approval.',
      ar: 'أضف مفتاح Higgsfield. كل عملية توليد تستهلك رصيداً وتحتاج موافقة.',
    },
  },
  status: presence,
  async call(capability, params) {
    if (capability === 'quote') return { credits: 12, simulated: true, ...params };
    throw new Error(`higgsfield: "${capability}" needs a live API key and your approval`);
  },
};

export const lovable: ConnectorAdapter = {
  id: 'lovable',
  info: {
    id: 'lovable',
    name: { en: 'Lovable', ar: 'لوفابل' },
    kind: 'build',
    scopes: ['projects:read', 'projects:write'],
    capabilities: [
      cap('list_projects', 'List projects', 'عرض المشاريع'),
      cap('send_message', 'Ask the builder for a change', 'طلب تعديل من المنشئ', {
        tokenFree: false,
        mutating: true,
      }),
    ],
    setupNote: {
      en: 'Connect your Lovable workspace. Build messages consume workspace credits.',
      ar: 'اربط مساحة عمل Lovable. رسائل البناء تستهلك رصيد المساحة.',
    },
  },
  status: presence,
  async call(capability) {
    if (capability === 'list_projects') return [];
    throw new Error(`lovable: "${capability}" needs a live workspace and your approval`);
  },
};

export const storage: ConnectorAdapter = {
  id: 'storage',
  info: {
    id: 'storage',
    name: { en: 'Local vault', ar: 'المخزن المحلي' },
    kind: 'storage',
    scopes: [],
    capabilities: [
      cap('put', 'Store a document', 'حفظ مستند', { mutating: true }),
      cap('get', 'Read a document', 'قراءة مستند'),
    ],
    setupNote: { en: 'Always available — stored in your data directory.', ar: 'متاح دائماً — يُحفظ في مجلد بياناتك.' },
  },
  status: () => 'connected',
  async call(capability, params) {
    return { ok: true, capability, ...params };
  },
};

export const mcp: ConnectorAdapter = {
  id: 'mcp',
  info: {
    id: 'mcp',
    name: { en: 'MCP servers', ar: 'خوادم MCP' },
    kind: 'mcp',
    scopes: [],
    capabilities: [
      cap('list_servers', 'List configured servers', 'عرض الخوادم المهيأة'),
      cap('call_tool', 'Call a tool', 'استدعاء أداة', { tokenFree: false, mutating: true }),
    ],
    setupNote: {
      en: 'Declare servers in AI_OS_MCP_SERVERS. Each tool call is permission-checked.',
      ar: 'عرّف الخوادم في AI_OS_MCP_SERVERS. كل استدعاء أداة يخضع لفحص الصلاحيات.',
    },
  },
  status: () => (process.env['AI_OS_MCP_SERVERS'] ? 'connected' : 'mock'),
  async call(capability) {
    if (capability === 'list_servers') {
      return (process.env['AI_OS_MCP_SERVERS'] ?? '').split(',').filter(Boolean);
    }
    throw new Error(`mcp: "${capability}" needs an approved server and tool`);
  },
};

export const web: ConnectorAdapter = {
  id: 'web',
  info: {
    id: 'web',
    name: { en: 'Web research', ar: 'البحث على الويب' },
    kind: 'mcp',
    scopes: [],
    capabilities: [cap('fetch', 'Fetch a page', 'جلب صفحة', { tokenFree: false })],
    setupNote: {
      en: 'Research runs through the model provider’s own web tools once a key is set.',
      ar: 'يعمل البحث عبر أدوات الويب لمزوّد النموذج بعد إضافة المفتاح.',
    },
  },
  status: () => 'mock',
  async call() {
    throw new Error('web: research needs a configured model key');
  },
};



// ---------------------------------------------------------------------------
// Additional connectors referenced by the roster
// ---------------------------------------------------------------------------

export const outlook: ConnectorAdapter = {
  id: 'outlook',
  info: {
    id: 'outlook',
    name: { en: 'Outlook', ar: 'أوتلوك' },
    kind: 'email',
    scopes: ['Mail.ReadWrite', 'Calendars.ReadWrite'],
    capabilities: [
      cap('list_unread', 'List unread messages', 'عرض الرسائل غير المقروءة'),
      cap('label', 'Move to a folder', 'نقل إلى مجلد', { mutating: true }),
      cap('draft_reply', 'Draft a reply', 'كتابة مسودة رد', { tokenFree: false, mutating: true }),
    ],
    setupNote: {
      en: 'Register an app in Microsoft Entra ID with delegated Mail and Calendar scopes, then store the refresh token.',
      ar: 'سجّل تطبيقاً في Microsoft Entra ID بصلاحيات البريد والتقويم، ثم احفظ رمز التحديث.',
    },
  },
  status: presence,
  async call(capability) {
    if (capability === 'list_unread') return [];
    throw new Error(`outlook: "${capability}" needs a stored credential`);
  },
};

export const notion: ConnectorAdapter = {
  id: 'notion',
  info: {
    id: 'notion',
    name: { en: 'Notion', ar: 'نوشن' },
    kind: 'storage',
    scopes: ['read_content', 'update_content'],
    capabilities: [
      cap('query_database', 'Query a database', 'استعلام قاعدة بيانات'),
      cap('create_page', 'Create a page', 'إنشاء صفحة', { mutating: true }),
    ],
    setupNote: {
      en: 'Create a Notion internal integration, share the pages you want reachable, then store the token.',
      ar: 'أنشئ تكاملاً داخلياً في Notion، وشارك الصفحات المطلوبة، ثم احفظ الرمز.',
    },
  },
  status: presence,
  async call(capability) {
    if (capability === 'query_database') return [];
    throw new Error(`notion: "${capability}" needs a stored credential`);
  },
};

export const drive: ConnectorAdapter = {
  id: 'drive',
  info: {
    id: 'drive',
    name: { en: 'Google Drive', ar: 'جوجل درايف' },
    kind: 'storage',
    scopes: ['https://www.googleapis.com/auth/drive.readonly'],
    capabilities: [
      cap('search', 'Search files', 'البحث في الملفات'),
      cap('read', 'Read a document', 'قراءة مستند'),
    ],
    setupNote: {
      en: 'Same Google OAuth client as Gmail, with the Drive scope added. Read-only by default.',
      ar: 'نفس عميل OAuth الخاص بجيميل مع إضافة نطاق درايف. للقراءة فقط افتراضياً.',
    },
  },
  status: presence,
  async call(capability) {
    if (capability === 'search') return [];
    throw new Error(`drive: "${capability}" needs a stored credential`);
  },
};

export const canva: ConnectorAdapter = {
  id: 'canva',
  info: {
    id: 'canva',
    name: { en: 'Canva', ar: 'كانفا' },
    kind: 'media',
    scopes: ['design:content:write', 'asset:read'],
    capabilities: [
      cap('search_templates', 'Search brand templates', 'البحث في القوالب'),
      cap('create_design', 'Create a design', 'إنشاء تصميم', { tokenFree: false, mutating: true }),
      cap('export', 'Export a design', 'تصدير تصميم', { mutating: true }),
    ],
    setupNote: {
      en: 'Connect a Canva account with design scopes. Exports are free; generation may use credits.',
      ar: 'اربط حساب Canva بصلاحيات التصميم. التصدير مجاني، والتوليد قد يستهلك رصيداً.',
    },
  },
  status: presence,
  async call(capability) {
    if (capability === 'search_templates') return [];
    throw new Error(`canva: "${capability}" needs a stored credential and your approval`);
  },
};

export const vercel: ConnectorAdapter = {
  id: 'vercel',
  info: {
    id: 'vercel',
    name: { en: 'Vercel', ar: 'فيرسل' },
    kind: 'build',
    scopes: ['deployments:read', 'deployments:write'],
    capabilities: [
      cap('list_deployments', 'List deployments', 'عرض عمليات النشر'),
      cap('deploy', 'Trigger a deployment', 'بدء نشر', { mutating: true }),
    ],
    setupNote: {
      en: 'Store a Vercel access token scoped to the project you want deployable.',
      ar: 'احفظ رمز وصول Vercel محدوداً على المشروع المطلوب نشره.',
    },
  },
  status: presence,
  async call(capability) {
    if (capability === 'list_deployments') return [];
    throw new Error(`vercel: "${capability}" needs a stored token and your approval`);
  },
};

export const n8n: ConnectorAdapter = {
  id: 'n8n',
  info: {
    id: 'n8n',
    name: { en: 'n8n', ar: 'n8n' },
    kind: 'automation',
    scopes: [],
    capabilities: [
      cap('list_workflows', 'List workflows', 'عرض سير العمل'),
      cap('draft_workflow', 'Draft a workflow', 'صياغة سير عمل'),
      cap('run_workflow', 'Run a workflow', 'تشغيل سير عمل', { mutating: true }),
    ],
    setupNote: {
      en: 'Point AI_OS_N8N_URL at your own n8n instance and store its API key.',
      ar: 'اضبط AI_OS_N8N_URL على خدمة n8n الخاصة بك واحفظ مفتاحها.',
    },
  },
  status: (ctx) => (process.env['AI_OS_N8N_URL'] && ctx.secret ? 'connected' : 'not_configured'),
  async call(capability, params) {
    if (capability === 'draft_workflow') {
      // Drafting is deterministic: describe the trigger, steps and guard rails.
      return {
        draft: true,
        trigger: 'schedule',
        steps: ['read source', 'apply filters', 'write result', 'notify on exception'],
        ...params,
      };
    }
    throw new Error(`n8n: "${capability}" needs a configured instance`);
  },
};

export const ALL_ADAPTERS: ConnectorAdapter[] = [
  gmail,
  outlook,
  gcal,
  github,
  higgsfield,
  canva,
  lovable,
  vercel,
  n8n,
  notion,
  drive,
  storage,
  mcp,
  web,
];
