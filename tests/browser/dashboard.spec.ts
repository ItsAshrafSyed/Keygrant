import {
  test,
  expect,
  type Page,
  type TestInfo,
  type Route,
  type Dialog,
  type Response as BrowserResponse,
} from '@playwright/test';
import { issuedSchema } from '../../apps/dashboard/src/api';

const ADMIN = 'browser-test-admin-'.repeat(4);
async function login(page: Page) {
  await page.getByLabel('Administrator token', { exact: true }).fill(ADMIN);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true }),
  ).toBeVisible();
}
async function noPageOverflow(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}
async function rpc(page: Page, secret: string, method: string, id = 1) {
  return page.request.post('/', {
    headers: { Authorization: 'Bearer ' + secret },
    data: { jsonrpc: '2.0', id, method, params: [] },
  });
}
async function navigate(page: Page, name: string) {
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name, exact: true })
    .click();
}

test('fresh dashboard lifecycle, policy enforcement, usage, and responsive states', async ({
  page,
}: { page: Page }, testInfo: TestInfo) => {
  const browserErrors: string[] = [];
  page.on('pageerror', (error: Error) => browserErrors.push(error.message));
  await page.goto('/dashboard/');
  await expect(
    page.getByRole('heading', { name: 'Connect to your gateway' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'First deployment' }),
  ).toBeVisible();
  await expect(
    page.getByText('There is no public bootstrap endpoint.', { exact: false }),
  ).toBeVisible();
  await noPageOverflow(page);
  await page
    .getByLabel('Administrator token', { exact: true })
    .fill('incorrect-token-'.repeat(4));
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('admin unauthorized');

  let releaseStatus: () => void = () => {};
  const pendingStatus = new Promise<void>((resolve) => {
    releaseStatus = resolve;
  });
  await page.route('**/api/status', async (route: Route) => {
    await pendingStatus;
    await route.continue();
  });
  await page.getByLabel('Administrator token', { exact: true }).fill(ADMIN);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Connecting…', exact: true }),
  ).toBeDisabled();
  releaseStatus();
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true }),
  ).toBeVisible();
  await page.unroute('**/api/status');
  await expect(
    page.getByText('No requests recorded.', { exact: true }).first(),
  ).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('overview-empty.png'),
    fullPage: true,
  });

  await navigate(page, 'Settings');
  await expect(
    page.getByRole('heading', { name: 'Deployment limits' }),
  ).toBeVisible();
  await page
    .getByLabel('All gateway requests per second', { exact: true })
    .fill('100');
  await page
    .getByLabel('Provider RPC requests per second', { exact: true })
    .fill('100');
  await page
    .getByLabel('Daily estimated credit budget', { exact: true })
    .fill('100');
  await page
    .getByLabel('Monthly estimated credit budget', { exact: true })
    .fill('100');
  page.once('dialog', (dialog: Dialog) => {
    void dialog.accept();
  });
  const settingsSaved = page.waitForResponse(
    (response: BrowserResponse) =>
      response.url().endsWith('/api/settings') &&
      response.request().method() === 'PUT',
  );
  await page.getByRole('button', { name: 'Save deployment limits' }).click();
  expect((await settingsSaved).status()).toBe(200);
  await expect(
    page.getByRole('button', { name: 'Save deployment limits' }),
  ).toBeEnabled();
  await noPageOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('settings.png'),
    fullPage: true,
  });

  await navigate(page, 'API credentials');
  await expect(
    page.getByText('No credentials yet.', { exact: false }),
  ).toBeVisible();
  await page
    .getByRole('button', { name: 'Create credential', exact: true })
    .click();
  await expect(
    page.getByRole('checkbox', { name: /^getBalance\b/ }),
  ).toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: /^sendTransaction\b/ }),
  ).not.toBeChecked();
  await page
    .getByLabel('Name', { exact: true })
    .fill('browser-' + testInfo.project.name);
  await page
    .getByLabel('Description', { exact: true })
    .fill('Browser lifecycle credential');
  const roleTemplate = page.getByLabel('Role template', { exact: true });
  await expect(roleTemplate).toBeVisible();
  await roleTemplate.selectOption('custom');
  await expect(roleTemplate).toHaveValue('custom');
  await page.getByRole('checkbox', { name: /^getBalance\b/ }).check();
  await page.getByLabel('Requests per second', { exact: true }).fill('1');
  await page
    .getByLabel('Daily estimated credit budget', { exact: true })
    .fill('4');
  await page
    .getByLabel('Monthly estimated credit budget', { exact: true })
    .fill('4');
  const createdResponse = page.waitForResponse(
    (response: BrowserResponse) =>
      response.url().endsWith('/api/keys') &&
      response.request().method() === 'POST',
  );
  await page
    .getByRole('button', { name: 'Create credential', exact: true })
    .click();
  const created = issuedSchema.parse(await (await createdResponse).json());
  const secretDialog = page.getByRole('dialog');
  await expect(secretDialog).toBeVisible();
  for (const label of ['Credential', 'Mainnet RPC URL', 'Devnet RPC URL'])
    await expect(secretDialog.getByLabel(label, { exact: true })).toBeVisible();
  await expect(
    secretDialog.getByLabel('Credential', { exact: true }),
  ).toHaveValue(created.secret);
  const secret = await secretDialog
    .getByLabel('Credential', { exact: true })
    .inputValue();
  expect(secret).toBe(created.secret);
  expect(
    await secretDialog
      .getByLabel('Mainnet RPC URL', { exact: true })
      .inputValue(),
  ).toContain('/?api-key=' + secret);
  await expect(
    secretDialog.getByLabel('Devnet RPC URL', { exact: true }),
  ).toHaveValue(`${testInfo.project.use.baseURL}/devnet?api-key=${secret}`);
  await secretDialog
    .getByRole('button', { name: 'I saved it · close', exact: true })
    .click();
  await expect(secretDialog).toHaveCount(0);
  expect(await page.content()).not.toContain(secret);

  const authorized = await rpc(page, secret, 'getBalance', 1);
  expect(authorized.status()).toBe(200);
  expect(await authorized.json()).toEqual({
    jsonrpc: '2.0',
    id: 1,
    result: 42,
  });
  const forbidden = await rpc(page, secret, 'sendTransaction', 2);
  expect(forbidden.status()).toBe(403);
  expect(await forbidden.json()).toMatchObject({
    id: 2,
    error: { message: 'method_forbidden' },
  });
  const tooFast = await page.request.post('/', {
    headers: { Authorization: 'Bearer ' + secret },
    data: [
      { jsonrpc: '2.0', id: 3, method: 'getBalance' },
      { jsonrpc: '2.0', id: 4, method: 'getBalance' },
    ],
  });
  expect(tooFast.status()).toBe(429);
  expect(await tooFast.json()).toMatchObject([
    { id: 3, error: { message: 'rate_limit_exceeded' } },
    { id: 4, error: { message: 'rate_limit_exceeded' } },
  ]);

  await expect(
    page.getByRole('button', { name: 'Edit', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.getByLabel('Description', { exact: true })).toHaveValue(
    'Browser lifecycle credential',
  );
  await page.getByLabel('Requests per second', { exact: true }).fill('10');
  await page
    .getByLabel('Daily estimated credit budget', { exact: true })
    .fill('2');
  await page
    .getByLabel('Monthly estimated credit budget', { exact: true })
    .fill('2');
  await page.getByRole('button', { name: 'Save policy', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'API credentials', exact: true }),
  ).toBeVisible();
  expect((await rpc(page, secret, 'getBalance', 5)).status()).toBe(200);
  const exhausted = await rpc(page, secret, 'getBalance', 6);
  expect(exhausted.status()).toBe(429);
  expect(await exhausted.json()).toMatchObject({
    id: 6,
    error: { message: 'credit_budget_exceeded' },
  });
  const usage = await page.request.get('/api/usage?key=' + created.key.id, {
    headers: { Authorization: 'Bearer ' + ADMIN },
  });
  expect(await usage.json()).toMatchObject({
    dailyUsed: 2,
    monthlyUsed: 2,
    totals: { requests: 6, success: 2, blocked: 4 },
  });
  await page.getByRole('button', { name: 'Usage', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: created.key.policy.name, exact: true }),
  ).toBeVisible();
  const monthlyMetric = page.locator('article').filter({
    has: page.getByText('Monthly estimated credits', { exact: true }),
  });
  await expect(monthlyMetric.locator('strong')).toHaveText('2');
  await noPageOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('usage.png'),
    fullPage: true,
  });

  await navigate(page, 'API credentials');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page
    .getByLabel('Daily estimated credit budget', { exact: true })
    .fill('5');
  await page
    .getByLabel('Monthly estimated credit budget', { exact: true })
    .fill('5');
  await page.getByRole('button', { name: 'Save policy', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Rotate', exact: true }),
  ).toBeEnabled();
  page.once('dialog', (dialog: Dialog) => {
    void dialog.accept();
  });
  await page.getByRole('button', { name: 'Rotate', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  const replacement = await page
    .getByRole('dialog')
    .getByLabel('Credential', { exact: true })
    .inputValue();
  expect(replacement).not.toBe(secret);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'I saved it · close', exact: true })
    .click();
  expect((await rpc(page, secret, 'getBalance', 7)).status()).toBe(401);
  expect((await rpc(page, replacement, 'getBalance', 8)).status()).toBe(200);
  await expect(
    page.getByRole('button', { name: 'Revoke', exact: true }),
  ).toBeEnabled();
  page.once('dialog', (dialog: Dialog) => {
    void dialog.accept();
  });
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(page.getByText('Revoked', { exact: true })).toBeVisible();
  expect((await rpc(page, replacement, 'getBalance', 9)).status()).toBe(401);
  await expect(
    page.getByRole('button', { name: 'Rotate', exact: true }),
  ).toBeDisabled();
  await noPageOverflow(page);
  await page.screenshot({
    path: testInfo.outputPath('credentials-revoked.png'),
    fullPage: true,
  });
  await navigate(page, 'Audit logs');
  for (const action of [
    'credential.create',
    'credential.update',
    'credential.rotate',
    'credential.revoke',
  ])
    await expect(page.getByText(action, { exact: true }).first()).toBeVisible();

  await page.route('**/api/usage', (route: Route) =>
    route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: { message: 'service_unavailable' } }),
    }),
  );
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('service unavailable');
  await page.unroute('**/api/usage');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(
    await page.evaluate(() => ({
      local: localStorage.length,
      session: sessionStorage.length,
    })),
  ).toEqual({ local: 0, session: 0 });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Connect to your gateway' }),
  ).toBeVisible();
  expect(await page.content()).not.toContain(secret);
  expect(await page.content()).not.toContain(replacement);
  await login(page);
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Connect to your gateway' }),
  ).toBeVisible();
  expect(browserErrors).toEqual([]);
});
