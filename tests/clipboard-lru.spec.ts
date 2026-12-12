import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';

let application: ElectronApplication;
test.beforeEach(async () => {
  await mkdir('.tmp', { recursive: true });
  const data = await mkdtemp(path.resolve('.tmp/clipboard-lru-'));
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    NEXLET_TEST_MODE: '1',
    NEXLET_USER_DATA: data,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ args: [process.cwd()], env });
  await expect((await application.firstWindow()).locator('.launcher-input')).toBeVisible();
  await application.evaluate(({ clipboard }) => {
    const n = (globalThis as any).__nexlet;
    n.clips.stop();
    // Exercise the real host/service/store flow without touching the user's clipboard or sending keys.
    clipboard.writeText = async (text: string) => {
      (globalThis as any).__copiedText = text;
    };
    n.platform.paste = async () => {
      (globalThis as any).__pasteRequested = true;
    };
    const now = Date.now();
    for (const [index, id] of ['old', 'middle', 'new'].entries())
      n.store.addClip({
        id,
        kind: 'text',
        text: `LRU ${id}`,
        hash: id,
        createdAt: now - (3 - index) * 60000,
        favorite: false,
      });
  });
});
test.afterEach(async () => {
  await application?.close();
});

test('键盘切换筛选不会粘贴，取消清空后焦点回到原按钮', async () => {
  const page = await application.firstWindow();
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const rows = page.locator('.clip-item');
  await expect(rows).toHaveCount(3);
  const image = page.getByRole('button', { name: '图像', exact: true });
  await image.press('Enter');
  await expect(image).toHaveAttribute('aria-pressed', 'true');
  await expect(rows).toHaveCount(0);
  await page.getByRole('button', { name: '全部', exact: true }).press('Space');
  await expect(rows).toHaveCount(3);
  await rows.first().click();
  await rows.nth(1).click({ modifiers: ['Shift'] });
  await expect(page.locator('.selection-status')).toContainText(
    process.platform === 'darwin' ? 'Command+C' : 'Ctrl+C',
  );
  expect(
    await application.evaluate(() =>
      Boolean((globalThis as any).__pasteRequested || (globalThis as any).__copiedText),
    ),
  ).toBe(false);
  const clear = page.getByRole('button', { name: '清空历史记录' });
  await clear.press('Enter');
  const modal = page.getByRole('dialog', { name: '清空剪贴板历史？' });
  await expect(modal.getByRole('button', { name: '取消' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(clear).toBeFocused();
  await expect(rows).toHaveCount(3);
});

test('剪贴板读取失败时可展开错误详情，重试成功后回到搜索框', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const store = (globalThis as any).__nexlet.clipStore;
    const next = store.clipPage.bind(store);
    store.clipPage = async () => {
      store.clipPage = next;
      throw Error('读取暂时失败');
    };
  });
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const error = page.locator('.clip-load-error');
  const summary = error.locator('summary');
  await expect(summary).toHaveText('无法加载剪贴板记录');
  await expect(error.locator('p')).toBeHidden();
  await summary.press('Space');
  await expect(error.locator('p')).toBeVisible();
  await summary.press('Enter');
  await expect(error.locator('p')).toBeHidden();
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.locator('.clip-item')).toHaveCount(3);
  await expect(page.getByLabel('搜索剪贴板')).toBeFocused();
  await expect(error).toHaveCount(0);
});

test('筛选期间不会复制或粘贴上一次的记录，查询完成后选中匹配项', async () => {
  const page = await application.firstWindow();
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  await expect(page.locator('.clip-item')).toHaveCount(3);
  await application.evaluate(() => {
    const host = globalThis as any;
    const store = host.__nexlet.clipStore;
    const read = store.clipIndex.bind(store);
    store.clipIndex = async (...args: unknown[]) => {
      if (args[0] === 'LRU old')
        await new Promise((resolve) => {
          host.__resumeIndex = resolve;
        });
      return read(...args);
    };
  });
  const search = page.getByLabel('搜索剪贴板');
  await search.fill('LRU old');
  await expect
    .poll(() => application.evaluate(() => typeof (globalThis as any).__resumeIndex))
    .toBe('function');
  await expect(page.locator('.clip-item')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '复制', exact: true })).toBeDisabled();
  await search.press('ArrowDown');
  await search.press('Enter');
  await search.press('Control+c');
  expect(
    await application.evaluate(() =>
      Boolean((globalThis as any).__pasteRequested || (globalThis as any).__copiedText),
    ),
  ).toBe(false);
  await application.evaluate(() => {
    (globalThis as any).__resumeIndex();
  });
  await expect(page.locator('.clip-item.selected')).toContainText('LRU old');
  await search.press('Control+c');
  await expect
    .poll(() => application.evaluate(() => (globalThis as any).__copiedText))
    .toBe('LRU old');
});

test('reuse refreshes visible order, keeps keyboard focus, and shows exact local time', async () => {
  const page = await application.firstWindow();
  await expect(page.locator('.launcher-input')).toBeVisible();
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const rows = page.locator('.clip-item');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('LRU new');
  const time = rows.first().locator('time');
  await expect(time).toHaveText(/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}:\d{2}$/);
  await expect(rows.first().locator('.clip-meta')).toContainText('1 分钟前');
  const localTime = await time.evaluate((node) =>
    new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(node.getAttribute('datetime')!)),
  );
  await expect(time).toHaveText(localTime);
  await rows.filter({ hasText: 'LRU old' }).click();
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await expect(rows.first()).toContainText('LRU old');
  await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
  await expect(rows.first().locator('.clip-meta')).toContainText('刚刚');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(rows.nth(1)).toContainText('LRU new');
  await page.evaluate(() => window.nexlet.call('clipAction', { action: 'paste', ids: ['middle'] }));
  await application.evaluate(() => {
    (globalThis as any).__nexlet.main.show();
  });
  await expect(rows.first()).toContainText('LRU middle');
  expect(
    await application.evaluate(() => ({
      text: (globalThis as any).__copiedText,
      paste: (globalThis as any).__pasteRequested,
    })),
  ).toEqual({ text: 'LRU middle', paste: true });
  await page.screenshot({ path: 'test-results/clipboard-lru.png' });
});
