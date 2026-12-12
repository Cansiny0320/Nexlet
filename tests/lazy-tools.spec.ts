import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Locator,
} from '@playwright/test';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';

let application: ElectronApplication;
test.beforeEach(async () => {
  await mkdir('.tmp', { recursive: true });
  const data = await mkdtemp(path.resolve('.tmp/lazy-tools-'));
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
  application = await electron.launch({
    args: [process.env.NEXLET_E2E_APP_ROOT || process.cwd()],
    env,
  });
});
test.afterEach(async () => {
  await application?.close();
});

async function pasteJson(input: Locator, value: string) {
  await expect(input).toBeFocused();
  await input.evaluate((node, text) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    node.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }),
    );
  }, value);
}

test('大 JSON 只渲染当前视口，滚动后保留节点的折叠状态和完整代码', async () => {
  const page = await application.firstWindow();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  const rows = Array.from({ length: 800 }, (_, index) => ({ name: 'Item-' + index, index }));
  const input = page.getByRole('textbox', { name: 'JSON 输入', exact: true });
  await pasteJson(input, JSON.stringify(rows));
  const tree = page.getByLabel('JSON 解析结果');
  await expect(tree).toContainText('Item-0');
  await tree.getByRole('button', { name: '折叠 [0]', exact: true }).click();
  await expect(tree).not.toContainText('Item-0');
  await tree.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(tree).toContainText('Item-799');
  expect(await tree.locator('.json-tree-line').count()).toBeLessThan(200);
  await tree.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(tree.getByRole('button', { name: '展开 [0]', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '切换代码视图' }).click();
  await expect(page.getByLabel('JSON 格式化结果')).toContainText('Item-0');
});

test('JSON 树折叠到 256 行后可全选所有内容，重新展开时保留当前位置', async () => {
  const page = await application.firstWindow();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  const input = page.getByRole('textbox', { name: 'JSON 输入', exact: true });
  const data = [...Array.from({ length: 253 }, (_, index) => 'item-' + index), []];
  await pasteJson(input, JSON.stringify(data));
  const tree = page.getByLabel('JSON 解析结果');
  const lines = tree.locator('.json-tree-line');
  await expect(tree).toContainText('item-0');
  expect(await lines.count()).toBeLessThan(200);
  await tree.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await tree.getByRole('button', { name: '折叠 [253]', exact: true }).click();
  await expect(lines).toHaveCount(256);
  const selected = await tree.evaluate((el) => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(el);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  });
  expect(selected.match(/"item-\d+"/g)).toHaveLength(253);
  await tree.getByRole('button', { name: '展开 [253]', exact: true }).click();
  await expect(tree).toContainText('item-252');
  await expect.poll(() => lines.count()).toBeLessThan(200);
});

test('粘贴后立刻编辑，自动解析保留最新输入，手动压缩的结果不会被替换', async () => {
  const page = await application.firstWindow();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  const input = page.getByRole('textbox', { name: 'JSON 输入', exact: true });
  await pasteJson(input, '{"next":1}');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText('42');
  await expect(input).toHaveText('{"next":42}');
  await expect(page.getByLabel('JSON 解析结果')).toContainText('42');
  await page.getByRole('button', { name: '压缩', exact: true }).click();
  await page.getByRole('button', { name: '切换代码视图' }).click();
  await expect(page.getByLabel('JSON 格式化结果')).toHaveText('{"next":42}');
});

test('从外部传入含 CRLF 的 JSON 时，格式化将光标定位到错误字符', async () => {
  const page = await application.firstWindow();
  await expect(page.locator('.launcher-input')).toBeVisible();
  await application.evaluate(() => {
    const payload = '{"name":"🙂",\r\n"two":2,\r\n"key":oops}';
    (globalThis as any).__nexlet.main.webContents.send(
      'host-change',
      'open-tool:' + JSON.stringify({ view: 'json', payload }),
    );
  });
  await page.getByRole('button', { name: '格式化', exact: true }).click();
  await expect(page.locator('.json-error')).toContainText('第 3 行，第 7 列');
  await expect(page.getByRole('textbox', { name: 'JSON 输入', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+ArrowRight');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('o');
});

test('对比两侧错误可以定位，长文档跳转后新旧值保持对齐', async () => {
  const page = await application.firstWindow();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  await page.getByRole('tab', { name: 'JSON 对比' }).click();
  const before = page.getByRole('textbox', { name: '原始 JSON', exact: true });
  const after = page.getByRole('textbox', { name: '修改后的 JSON', exact: true });
  const compare = page.getByRole('button', { name: '开始对比' });
  await expect(compare).toBeDisabled();
  await before.fill('{"value":1}');
  await after.fill('{\n "value":oops}');
  await compare.click();
  await expect(page.locator('.json-error')).toHaveText('修改后的 JSON 格式错误，第 2 行，第 10 列');
  await expect(after).toBeFocused();
  const rows = Array.from({ length: 700 }, (_, i) => 'row-' + i);
  await before.fill(JSON.stringify(rows));
  rows[654] = 'updated-654';
  await after.fill(JSON.stringify(rows));
  await expect(page.locator('.json-error')).toHaveCount(0);
  await compare.click();
  await page.getByRole('button', { name: '下一处差异' }).click();
  await expect(
    page.locator('.cm-merge-a .cm-changedLine').filter({ hasText: 'row-654' }),
  ).toBeInViewport();
  await expect(
    page.locator('.cm-merge-b .cm-changedLine').filter({ hasText: 'updated-654' }),
  ).toBeInViewport();
});

test('homepage leaves tool code unloaded; JSON loads once and remains usable on reopening', async () => {
  const page = await application.firstWindow();
  await expect(page.locator('.launcher-input')).toBeVisible();
  // file: resource timing entries are not exposed by Chromium. Debugger.enable
  // reports already parsed scripts as well as subsequent dynamic imports.
  const debuggerSession = await page.context().newCDPSession(page);
  const scripts: string[] = [];
  debuggerSession.on('Debugger.scriptParsed', (script) => scripts.push(script.url));
  await debuggerSession.send('Debugger.enable');
  expect(
    scripts.filter((url) =>
      /\/(JsonTool|Scratchpad|Clipboard|Plugins|Settings|FileSearch|CommandManager|pinyin-pro)-/.test(
        url,
      ),
    ),
  ).toEqual([]);
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  await expect(page.getByRole('textbox', { name: 'JSON 输入', exact: true })).toBeFocused();
  const loaded = scripts.filter((url) => /\/JsonTool-.*\.js$/.test(url));
  expect(loaded).toHaveLength(1);
  await page.getByRole('textbox', { name: 'JSON 输入', exact: true }).fill('{"value":123}');
  await expect(page.getByLabel('JSON 解析结果')).toContainText('123');
  await page.getByRole('button', { name: '返回首页', exact: true }).click();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  await expect(page.getByRole('textbox', { name: 'JSON 输入', exact: true })).toBeVisible();
  expect(scripts.filter((url) => /\/JsonTool-.*\.js$/.test(url))).toEqual(loaded);
});

test('failed tool chunk keeps the shell usable and can return home', async () => {
  const page = await application.firstWindow();
  await expect(page.locator('.launcher-input')).toBeVisible();
  await application.evaluate(({ session, net }) => {
    session.defaultSession.protocol.handle('file', (request) =>
      /\/JsonTool-[^/]+\.js$/.test(new URL(request.url).pathname)
        ? new Response('fixture failure', { status: 500 })
        : net.fetch(request.url, { bypassCustomProtocolHandlers: true }),
    );
  });
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  await expect(page.getByRole('alert')).toContainText('工具加载失败');
  await page.getByRole('button', { name: '返回首页', exact: true }).first().click();
  await expect(page.locator('.launcher-input')).toBeVisible();
});

test('detaching waits for a delayed tool module before releasing the source', async () => {
  const page = await application.firstWindow();
  await expect(page.locator('.launcher-input')).toBeVisible();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'JSON 输入', exact: true }).fill('{"draft":"keep me"}');
  await expect(page.getByLabel('JSON 解析结果')).toContainText('keep me');
  await application.evaluate(({ session, net }) => {
    session.defaultSession.protocol.handle('file', async (request) => {
      if (/\/JsonTool-[^/]+\.js$/.test(new URL(request.url).pathname)) {
        (globalThis as any).__waitingForTool = true;
        await new Promise<void>((resolve) => {
          (globalThis as any).__releaseTool = resolve;
        });
      }
      return net.fetch(request.url, { bypassCustomProtocolHandlers: true });
    });
  });
  const window = application.waitForEvent('window');
  await page.getByRole('button', { name: '分离为独立窗口', exact: true }).click();
  const popup = await window;
  await expect
    .poll(() => application.evaluate(() => (globalThis as any).__waitingForTool))
    .toBe(true);
  // A delayed restore must not release the source draft before it completes.
  await page.waitForTimeout(150);
  await expect(page.getByRole('textbox', { name: 'JSON 输入', exact: true })).toHaveText(
    '{"draft":"keep me"}',
  );
  await expect(page.getByRole('status')).toContainText('正在恢复独立窗口');
  await application.evaluate(() => (globalThis as any).__releaseTool());
  await expect(page.locator('.launcher-input')).toBeVisible();
  await expect(popup.getByRole('textbox', { name: 'JSON 输入', exact: true })).toHaveText(
    '{"draft":"keep me"}',
  );
  await expect(popup.getByLabel('JSON 解析结果')).toContainText('keep me');
});

test('failed detached module retains the source tool and its draft', async () => {
  const page = await application.firstWindow();
  await expect(page.locator('.launcher-input')).toBeVisible();
  await page.getByRole('button', { name: 'JSON 工具', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'JSON 输入', exact: true }).fill('{"draft":42}');
  await application.evaluate(({ session, net }) => {
    session.defaultSession.protocol.handle('file', (request) =>
      /\/JsonTool-[^/]+\.js$/.test(new URL(request.url).pathname)
        ? new Response('fixture failure', { status: 500 })
        : net.fetch(request.url, { bypassCustomProtocolHandlers: true }),
    );
  });
  await page.getByRole('button', { name: '分离为独立窗口', exact: true }).click();
  await expect(page.locator('.toast')).toBeVisible();
  await expect(page.locator('.handoff-overlay')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'JSON 输入', exact: true })).toHaveText(
    '{"draft":42}',
  );
  await expect.poll(() => application.windows().length).toBe(1);
});
