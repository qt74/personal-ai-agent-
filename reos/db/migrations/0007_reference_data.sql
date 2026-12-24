-- 0007_reference_data.sql — roles, permissions and the agent catalogue.
-- Reference data only: no organisation-specific rows here.

insert into role (code, name_en, name_ar, description) values
  ('owner',           'Owner / Super Admin',  'المالك',               'Full visibility and authority across every legal entity.'),
  ('company_admin',   'Company Administrator','مدير الشركة',          'Administers one legal entity.'),
  ('financial_controller','Financial Controller','المراقب المالي',    'Owns the ledger, reconciliation and financial approvals.'),
  ('accountant',      'Accountant',           'محاسب',                'Records collections and expenses; cannot approve or reconcile alone.'),
  ('property_manager','Property Manager',     'مدير العقارات',        'Operates properties, units and maintenance.'),
  ('leasing_agent',   'Leasing Employee',     'موظف التأجير',         'Handles enquiries, viewings, applications and leases.'),
  ('maintenance_manager','Maintenance Manager','مدير الصيانة',        'Triage, assignment and vendor management.'),
  ('technician',      'Maintenance Technician','فني الصيانة',         'Works assigned work orders only.'),
  ('support',         'Customer Support',     'خدمة العملاء',         'Tenant communication and routing.'),
  ('auditor',         'External Auditor',     'المدقق الخارجي',       'Read-only access to financial records and audit trail.'),
  ('tenant_portal',   'Tenant',               'المستأجر',             'Own lease, payments and maintenance requests only.');

insert into permission (code, description, is_sensitive) values
  ('org.manage',              'Manage organisation settings and users', true),
  ('entity.manage',           'Create and edit legal entities', true),
  ('property.read',           'View properties and units', false),
  ('property.write',          'Create and edit properties and units', false),
  ('lease.read',              'View leases and contracts', false),
  ('lease.write',             'Create and edit leases', false),
  ('lease.terminate',         'Terminate or renew a lease', true),
  ('document.read',           'View documents', false),
  ('document.upload',         'Upload documents', false),
  ('finance.read',            'View financial records and reports', false),
  ('finance.receipt.record',  'Record a collected payment', false),
  ('finance.receipt.verify',  'Verify a collected payment', true),
  ('finance.deposit.record',  'Record a bank deposit', false),
  ('finance.bank.import',     'Import bank statements', true),
  ('finance.bank.match',      'Match bank transactions', true),
  ('finance.reconcile',       'Run and sign off reconciliation', true),
  ('finance.journal.post',    'Post journal entries', true),
  ('finance.expense.record',  'Record an expense', false),
  ('finance.expense.approve', 'Approve an expense for payment', true),
  ('maintenance.read',        'View maintenance requests', false),
  ('maintenance.write',       'Create and update maintenance requests', false),
  ('maintenance.assign',      'Assign work orders and vendors', false),
  ('marketplace.read',        'View listings and enquiries', false),
  ('marketplace.write',       'Edit listings', false),
  ('marketplace.publish',     'Publish a listing publicly', true),
  ('enquiry.respond',         'Reply to enquiries and conversations', false),
  ('advisory.read',           'View AI advisory output', false),
  ('advisory.request',        'Request AI analysis', false),
  ('approval.decide',         'Approve or reject pending actions', true),
  ('audit.read',              'Read the audit trail', true),
  ('employee.manage',         'Manage employees and role grants', true),
  ('report.export',           'Export reports and data', true);

insert into role_permission (role_code, permission_code)
select 'owner', code from permission;

insert into role_permission (role_code, permission_code) values
  ('company_admin','entity.manage'),('company_admin','property.read'),('company_admin','property.write'),
  ('company_admin','lease.read'),('company_admin','lease.write'),('company_admin','document.read'),
  ('company_admin','document.upload'),('company_admin','finance.read'),('company_admin','maintenance.read'),
  ('company_admin','maintenance.write'),('company_admin','marketplace.read'),('company_admin','marketplace.write'),
  ('company_admin','advisory.read'),('company_admin','approval.decide'),('company_admin','employee.manage'),
  ('company_admin','report.export'),('company_admin','audit.read'),

  ('financial_controller','property.read'),('financial_controller','lease.read'),
  ('financial_controller','document.read'),('financial_controller','finance.read'),
  ('financial_controller','finance.receipt.record'),('financial_controller','finance.receipt.verify'),
  ('financial_controller','finance.deposit.record'),('financial_controller','finance.bank.import'),
  ('financial_controller','finance.bank.match'),('financial_controller','finance.reconcile'),
  ('financial_controller','finance.journal.post'),('financial_controller','finance.expense.record'),
  ('financial_controller','finance.expense.approve'),('financial_controller','approval.decide'),
  ('financial_controller','audit.read'),('financial_controller','report.export'),
  ('financial_controller','advisory.read'),

  ('accountant','property.read'),('accountant','lease.read'),('accountant','document.read'),
  ('accountant','document.upload'),('accountant','finance.read'),('accountant','finance.receipt.record'),
  ('accountant','finance.deposit.record'),('accountant','finance.expense.record'),

  ('property_manager','property.read'),('property_manager','property.write'),('property_manager','lease.read'),
  ('property_manager','document.read'),('property_manager','document.upload'),
  ('property_manager','maintenance.read'),('property_manager','maintenance.write'),
  ('property_manager','maintenance.assign'),('property_manager','marketplace.read'),
  ('property_manager','marketplace.write'),('property_manager','advisory.read'),
  ('property_manager','enquiry.respond'),

  ('leasing_agent','property.read'),('leasing_agent','lease.read'),('leasing_agent','lease.write'),
  ('leasing_agent','document.read'),('leasing_agent','document.upload'),
  ('leasing_agent','marketplace.read'),('leasing_agent','marketplace.write'),
  ('leasing_agent','enquiry.respond'),

  ('maintenance_manager','property.read'),('maintenance_manager','maintenance.read'),
  ('maintenance_manager','maintenance.write'),('maintenance_manager','maintenance.assign'),
  ('maintenance_manager','finance.expense.record'),('maintenance_manager','document.upload'),

  ('technician','maintenance.read'),('technician','maintenance.write'),('technician','document.upload'),

  ('support','property.read'),('support','lease.read'),('support','maintenance.read'),
  ('support','maintenance.write'),('support','marketplace.read'),('support','enquiry.respond'),

  ('auditor','property.read'),('auditor','lease.read'),('auditor','document.read'),
  ('auditor','finance.read'),('auditor','audit.read'),('auditor','report.export'),

  ('tenant_portal','maintenance.write');

insert into ai_agent (code, name_en, name_ar, purpose, allowed_permissions, requires_approval_for) values
  ('property_ops','Property Management Agent','وكيل إدارة العقارات',
   'Watches occupancy, unit status and data completeness; proposes corrections.',
   '{property.read,lease.read,maintenance.read}', '{property.write}'),
  ('financial_monitor','Financial Monitoring Agent','وكيل المراقبة المالية',
   'Monitors expected vs collected vs deposited vs bank-matched money and raises gaps.',
   '{finance.read,lease.read}', '{}'),
  ('contract_analyst','Contract Analysis Agent','وكيل تحليل العقود',
   'Extracts contract terms from uploaded documents for human confirmation.',
   '{document.read,lease.read}', '{lease.write}'),
  ('tenant_acquisition','Tenant Acquisition Agent','وكيل جذب المستأجرين',
   'Drafts listings and follows up on enquiries.',
   '{marketplace.read,enquiry.respond}', '{marketplace.publish}'),
  ('customer_support','Customer Support Agent','وكيل خدمة العملاء',
   'Answers tenant and prospect questions and routes what it cannot answer.',
   '{marketplace.read,lease.read,maintenance.write,enquiry.respond}', '{}'),
  ('maintenance_coord','Maintenance Coordination Agent','وكيل تنسيق الصيانة',
   'Classifies requests, suggests priority and technician, tracks SLA.',
   '{maintenance.read,maintenance.write}', '{maintenance.assign}'),
  ('market_research','Market Research Agent','وكيل أبحاث السوق',
   'Collects and dates market comparables from authorised sources only.',
   '{advisory.read}', '{}'),
  ('investment_advisor','Investment Advisory Agent','وكيل الاستشارات الاستثمارية',
   'Buy / sell / renovate / reprice analysis with stated assumptions and confidence.',
   '{finance.read,property.read,lease.read,advisory.read}', '{}'),
  ('reporting','Reporting Agent','وكيل التقارير',
   'Builds scheduled owner reports from authorised data.',
   '{finance.read,property.read,report.export}', '{}'),
  ('risk_detection','Risk Detection Agent','وكيل كشف المخاطر',
   'Flags returned cheques, collection anomalies, expiring contracts and SLA breaches.',
   '{finance.read,lease.read,maintenance.read,audit.read}', '{}');
