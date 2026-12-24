// Browser smoke test against a running server (synthetic seed). Usage: BASE_URL=http://localhost:3000 SHOTS_DIR=/tmp/shots node tests/e2e/smoke.cjs
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url()}`); });
  const BASE = process.env.BASE_URL || 'http://localhost:3000';
  const SHOTS = process.env.SHOTS_DIR;
  if (SHOTS) require('fs').mkdirSync(SHOTS, { recursive: true });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }); };

  await page.goto(BASE + '/login');
  await page.fill('#email', 'owner@example.test');
  await page.fill('#password', 'Synthetic-Dev-2026!');
  await page.click('button[type=submit]');
  await page.waitForURL('**/dashboard');
  await shot('01-dashboard');
  const routes = ['/properties', '/leases', '/leases?filter=expiring', '/finance', '/finance?view=cash', '/finance?view=overdue',
    '/finance/reconciliation', '/finance/bank', '/maintenance', '/listings', '/alerts', '/audit', '/leases/new'];
  for (const r of routes) {
    const resp = await page.goto(BASE + r);
    console.log(resp.status(), r, (await page.title()));
  }
  await page.goto(BASE + '/finance/reconciliation'); await shot('02-reconciliation');
  await page.goto(BASE + '/finance/bank'); await shot('03-bank');
  await page.goto(BASE + '/properties'); await shot('04-properties');
  await page.click('table a >> nth=0'); await page.waitForLoadState(); console.log('property detail', page.url()); await shot('05-property');
  await page.goto(BASE + '/leases'); await page.click('table a >> nth=0'); await page.waitForLoadState();
  console.log('lease detail', page.url()); await shot('06-lease');
  // Arabic
  await page.goto(BASE + '/dashboard');
  await page.click('aside form button >> nth=0'); await page.waitForLoadState(); await shot('07-dashboard-ar');
  console.log('dir=', await page.getAttribute('html', 'dir'));
  // Public
  await page.goto(BASE + '/rent'); await shot('08-rent');
  await page.click('main ul a >> nth=0'); await page.waitForLoadState(); console.log('listing', page.url());
  const ld = await page.locator('script[type="application/ld+json"]').textContent(); console.log('jsonld ok', JSON.parse(ld)['@type']);
  await page.fill('input[name=name]', 'Test Visitor'); await page.fill('input[name=email]', 'visitor@example.test');
  await page.click('form button.btn-gold'); await page.waitForLoadState(); console.log('enquiry ->', page.url()); await shot('09-listing');
  await page.goto(BASE + '/ar/rent'); await shot('10-rent-ar');
  // Restricted role
  const p2 = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await p2.goto(BASE + '/login'); await p2.fill('#email', 'technician@example.test'); await p2.fill('#password', 'Synthetic-Dev-2026!');
  await p2.click('button[type=submit]'); await p2.waitForURL('**/dashboard');
  await p2.goto(BASE + '/finance'); console.log('technician /finance ->', p2.url());
  const api = await p2.request.get(BASE + '/api/reconciliation'); console.log('technician api/reconciliation', api.status());
  console.log('ERRORS', JSON.stringify(errors));
  await browser.close();
})();
