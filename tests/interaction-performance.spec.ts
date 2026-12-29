import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test';
import { copyFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

let application: ElectronApplication;
test.beforeEach(async () => {
  const env: Record<string, string> = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    NEXLET_TEST_MODE: '1',
    NEXLET_TEST_LOCALE: 'zh-CN',
    NEXLET_USER_DATA: await mkdtemp(path.join(tmpdir(), 'nexlet-interactions-')),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ args: [process.cwd()], env });
  await expect((await application.firstWindow()).locator('.launcher-input')).toBeVisible();
  await expect
    .poll(() => application.evaluate(() => (globalThis as any).__nexlet.catalog.loading))
    .toBe(false);
});
test.afterEach(async () => {
  await application?.close();
});

test('普通结果不等待正则最终响应或图标，旧查询的延迟响应不能覆盖新查询', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const n = (globalThis as any).__nexlet;
    n.catalog.items = [
      {
        id: 'app:fast',
        name: 'Fast App',
        kind: 'app',
        subtitle: 'fixture',
        keywords: [],
        path: '/fixture.app',
      },
      { id: 'app:next', name: 'Next App', kind: 'app', subtitle: 'fixture', keywords: [] },
    ];
    n.store.set('plugins', [
      {
        enabled: true,
        directory: '/fixture',
        manifest: {
          id: 'org.nexlet.test',
          name: 'fixture',
          version: '1.0.0',
          main: 'index.html',
          features: [
            {
              code: 'regex',
              name: 'Regex Handler',
              keywords: [],
              matches: [{ type: 'regex', pattern: '^Fast' }],
            },
          ],
        },
      },
    ]);
    const original = n.matcher.search.bind(n.matcher);
    n.matcher.search = async (...args: any[]) => {
      const result = await original(...args);
      if (args[3] === 'Fast')
        await new Promise((resolve) => {
          (globalThis as any).__releaseSearch = resolve;
        });
      return result;
    };
    const icons = n.catalog.withIcons.bind(n.catalog);
    n.catalog.withIcons = async (items: any[]) => {
      if (items.some((item) => item.id === 'app:fast'))
        await new Promise((resolve) => {
          (globalThis as any).__releaseIcons = resolve;
        });
      return icons(items);
    };
    n.main.webContents.send('host-change', 'state');
  });
  await page.locator('.launcher-input').fill('Fast');
  await expect(page.locator('[data-command-id="app:fast"]')).toBeVisible();
  await expect
    .poll(() => application.evaluate(() => typeof (globalThis as any).__releaseSearch))
    .toBe('function');
  await expect
    .poll(() => application.evaluate(() => typeof (globalThis as any).__releaseIcons))
    .toBe('function');
  await expect(page.locator('[data-command-id="plugin:org.nexlet.test:regex"]')).toHaveCount(0);
  await page.locator('.launcher-input').fill('Next');
  await expect(page.locator('[data-command-id="app:next"]')).toBeVisible();
  await application.evaluate(() => {
    (globalThis as any).__releaseSearch();
    (globalThis as any).__releaseIcons();
  });
  await expect(page.locator('[data-command-id="app:fast"]')).toHaveCount(0);
  await expect(page.locator('[data-command-id="app:next"]')).toBeVisible();
});

test('搜索失败后可重试，链接动作退出后可继续用键盘选择', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const matcher = (globalThis as any).__nexlet.matcher;
    const original = matcher.search;
    matcher.search = async () => {
      matcher.search = original;
      throw Error('搜索暂不可用');
    };
  });
  const input = page.locator('.launcher-input');
  const url = 'https://example.com/nexlet-test';
  await input.fill(url);
  await expect(page.getByRole('alert')).toContainText('搜索暂不可用');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.locator('[data-command-id="input:url"]')).toHaveClass(/selected/);
  await expect(input).toBeFocused();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('menuitem', { name: '打开', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(url);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-command-id="match:clipboard"]')).toHaveClass(/selected/);
  await page.getByRole('button', { name: '清除搜索' }).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeFocused();
});

test('搜索只读取一份命令配置，不触发完整状态和自启动查询', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const n = (globalThis as any).__nexlet;
    n.catalog.items = Array.from({ length: 1000 }, (_, i) => ({
      id: 'app:' + i,
      name: 'Fixture ' + i,
      kind: 'app',
      subtitle: 'fixture',
      keywords: [],
    }));
    const read = n.store.get.bind(n.store);
    (globalThis as any).__configReads = 0;
    n.store.get = (key: string, fallback: unknown) => {
      if (key === 'command-config') (globalThis as any).__configReads++;
      return read(key, fallback);
    };
    n.shortcuts.apply = () => {
      throw Error('search must not synchronize shortcuts');
    };
  });
  const result = await page.evaluate(() =>
    window.nexlet.call('search', { query: 'Fixture', from: 'input' }),
  );
  expect(result.results).toHaveLength(60);
  expect(await application.evaluate(() => (globalThis as any).__configReads)).toBeLessThan(10);
});

test('下载进度与无关状态不重复搜索或同步快捷键，命令变化仍重新搜索', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const n = (globalThis as any).__nexlet;
    n.catalog.items = [
      { id: 'app:stable', name: 'Stable Fixture', kind: 'app', subtitle: '', keywords: [] },
    ];
    n.main.webContents.send('host-change', 'state');
  });
  await page.locator('.launcher-input').fill('Stable');
  await expect(page.locator('[data-command-id="app:stable"]')).toBeVisible();
  await application.evaluate(() => {
    const n = (globalThis as any).__nexlet;
    const counts = ((globalThis as any).__refreshCounts = { search: 0, shortcuts: 0, startup: 0 });
    for (const [owner, method, key] of [
      [n.matcher, 'search', 'search'],
      [n.shortcuts, 'apply', 'shortcuts'],
      [n.startup, 'read', 'startup'],
    ] as const) {
      const original = owner[method].bind(owner);
      owner[method] = (...args: any[]) => {
        counts[key]++;
        return original(...args);
      };
    }
    for (let percent = 1; percent <= 20; percent++)
      n.updates.set({ phase: 'downloading', percent });
    for (let i = 0; i < 3; i++) n.main.webContents.send('host-change', 'state');
  });
  // Allow the existing 60 ms search debounce to run if a state update invalidated it.
  await page.waitForTimeout(200);
  expect(await application.evaluate(() => (globalThis as any).__refreshCounts)).toEqual({
    search: 0,
    shortcuts: 0,
    startup: 0,
  });
  await application.evaluate(() => {
    const n = (globalThis as any).__nexlet;
    n.catalog.items.push({
      id: 'app:changed',
      name: 'Stable Changed',
      kind: 'app',
      subtitle: '',
      keywords: [],
    });
    n.main.webContents.send('host-change', 'state');
  });
  await expect(page.locator('[data-command-id="app:changed"]')).toBeVisible();
  expect(
    await application.evaluate(() => (globalThis as any).__refreshCounts.search),
  ).toBeGreaterThan(0);
});

test('剪贴板虚拟滚动、跨页多选、全文展开与独立窗口恢复', async () => {
  const page = await application.firstWindow();
  await application.evaluate(({ clipboard }) => {
    const n = (globalThis as any).__nexlet;
    clipboard.writeText = async (text: string) => {
      (globalThis as any).__copied = text;
    };
    for (let i = 0; i < 200; i++)
      n.store.addClip({
        id: 'clip-' + i,
        hash: 'clip-' + i,
        kind: 'text',
        text: ('record-' + i + ' ').padEnd(4096, 'x') + ' tail-only-' + i,
        createdAt: Date.now() + i,
        favorite: false,
      });
  });
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  await expect(page.locator('[data-clip-id="clip-199"]')).toBeVisible();
  expect(await page.locator('.clip-item').count()).toBeLessThan(40);
  await page.locator('[data-clip-id="clip-199"]').click();
  await page.locator('.clipboard-list').evaluate((node) => {
    node.scrollTop = node.scrollHeight / 2;
  });
  await expect
    .poll(
      async () =>
        await page
          .locator('.clip-item')
          .evaluateAll((nodes) =>
            nodes.some((node) => Number(node.getAttribute('data-clip-id')?.split('-')[1]) < 120),
          ),
    )
    .toBe(true);
  const target = await page.locator('.clip-item').evaluateAll((nodes) => {
    const list = document.querySelector('.clipboard-list')!.getBoundingClientRect();
    return nodes
      .find((node) => {
        const rect = node.getBoundingClientRect();
        return rect.top >= list.top && rect.bottom <= list.bottom;
      })!
      .getAttribute('data-clip-id')!;
  });
  const targetNumber = Number(target.split('-')[1]);
  await page.locator(`[data-clip-id="${target}"]`).click({ modifiers: ['Shift'] });
  await expect(page.locator('.selection-status')).toContainText(`已选择 ${200 - targetNumber} 项`);
  await page.getByRole('button', { name: '复制', exact: true }).click();
  await expect
    .poll(() => application.evaluate(() => typeof (globalThis as any).__copied))
    .toBe('string');
  const copied = await application.evaluate(() => (globalThis as any).__copied as string);
  expect(copied.startsWith('record-199 ')).toBe(true);
  expect(copied.endsWith('tail-only-' + targetNumber)).toBe(true);
  await page.getByLabel('搜索剪贴板').fill('tail-only-0');
  const row = page.locator('[data-clip-id="clip-0"]');
  await expect(row).toBeVisible();
  await expect(page.locator('.clip-item')).toHaveCount(1);
  await row.getByRole('button', { name: '展开', exact: true }).click();
  await expect(row).toContainText('tail-only-0');
  await expect(page.getByRole('button', { name: '打开独立剪贴板' })).toBeEnabled();
  const popupPromise = application.waitForEvent('window');
  await page.getByRole('button', { name: '打开独立剪贴板' }).click();
  const popup = await popupPromise;
  await expect(popup.getByLabel('搜索剪贴板')).toHaveValue('tail-only-0');
  await expect(popup.locator('[data-clip-id="clip-0"]')).toHaveAttribute('aria-selected', 'true');
  await expect(popup.locator('.clip-text.expanded')).toContainText('tail-only-0');
  await expect(page.locator('.launcher-input')).toBeVisible();
  await popup.screenshot({ path: 'test-results/clipboard-paged-detached.png' });
  await popup.close();
});

test('长文本预览保留完整字符，换行不会在选中的文本中插入额外内容', async () => {
  const page = await application.firstWindow();
  const preview = ('x'.repeat(599) + '🙂' + '工具👩🏽‍💻'.repeat(12000)).padEnd(199999, 'y');
  await application.evaluate((_, text) => {
    const { store, clips } = (globalThis as any).__nexlet;
    clips.stop();
    store.addClip({
      id: 'long',
      hash: 'long',
      kind: 'text',
      text,
      createdAt: Date.now(),
      favorite: false,
    });
  }, preview + '👍全文');
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const row = page.locator('[data-clip-id="long"]');
  await expect(row.locator('.clip-text')).toHaveText('x'.repeat(599));
  await row.getByRole('button', { name: '展开', exact: true }).click();
  await expect(row.getByRole('status')).toContainText('复制记录时会使用全文');
  const selected = await row.locator('.clip-text.expanded').evaluate((node) => {
    const selection = window.getSelection()!;
    selection.selectAllChildren(node);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  });
  expect(selected).toBe(preview);
});

test('剪贴板跨页选择提示数量限制，删除末项后仍能看到并操作相邻记录', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const { store, clips } = (globalThis as any).__nexlet;
    clips.stop();
    const now = Date.now();
    for (let i = 0; i < 340; i++) {
      const id = 'range-' + i;
      store.addClip({ id, hash: id, kind: 'text', text: id, createdAt: now + i, favorite: false });
    }
  });
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  await expect(page.locator('[data-clip-id="range-339"]')).toHaveAttribute('aria-selected', 'true');
  const list = page.locator('.clipboard-list');
  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const last = list.locator('[data-clip-id="range-0"]');
  await expect(last).toBeInViewport();
  await last.click({ modifiers: ['Shift'] });
  await expect(page.locator('.selection-status')).toContainText('已选择 340 项');
  await expect(page.locator('.selection-status')).toContainText('256');
  const copy = page.getByRole('button', { name: '复制', exact: true });
  await expect(copy).toBeDisabled();
  await expect(last).toBeInViewport({ ratio: 0.98 });
  await last.click();
  await expect(copy).toBeEnabled();
  await expect(page.locator('.selection-status')).toHaveCount(0);
  await list.press('Delete');
  await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click();
  const neighbor = list.locator('[data-clip-id="range-1"]');
  await expect(neighbor).toHaveAttribute('aria-selected', 'true');
  await expect(neighbor).toBeInViewport();
  await expect(copy).toBeEnabled();
});

test('多选恢复后取消最后一项，屏幕外的 256 项可以立即合并复制', async () => {
  const page = await application.firstWindow();
  const selected = await application.evaluate(({ clipboard }) => {
    const host = (globalThis as any).__nexlet;
    host.clips.stop();
    clipboard.writeText = async (text: string) => {
      host.copiedBatch = text;
    };
    const now = Date.now();
    const ids = Array.from({ length: 500 }, (_, i) => {
      const id = 'distant-' + i;
      host.store.addClip({
        id,
        hash: id,
        kind: 'text',
        text: id,
        createdAt: now + i,
        favorite: false,
      });
      return id;
    }).reverse();
    const selected = ids.slice(0, 256);
    host.drafts.save('main:clipboard', {
      values: {
        cursor: 499,
        cursorId: ids[499],
        selected: [...selected, ids[499]],
        kind: 'all',
      },
    });
    return selected;
  });
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const last = page.locator('[data-clip-id="distant-0"]');
  await expect(last).toBeInViewport();
  const copy = page.getByRole('button', { name: '复制', exact: true });
  await expect(copy).toBeDisabled();
  await last.click({ modifiers: ['ControlOrMeta'] });
  await expect(page.locator('.selection-status')).toContainText('已选择 256 项');
  await expect(copy).toBeEnabled();
  await expect(last).toBeInViewport();
  await copy.click();
  await expect
    .poll(() => application.evaluate(() => (globalThis as any).__nexlet.copiedBatch))
    .toBe(selected.join('\n'));
});

test('剪贴板收到新记录时回到顶部并选中最新记录', async () => {
  const page = await application.firstWindow();
  await application.evaluate(() => {
    const n = (globalThis as any).__nexlet;
    for (let i = 0; i < 200; i++)
      n.store.addClip({
        id: 'scroll-' + i,
        hash: 'scroll-' + i,
        kind: 'text',
        text: 'scroll record ' + i,
        createdAt: Date.now() + i,
        favorite: false,
      });
  });
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  await expect(page.locator('[data-clip-id="scroll-199"]')).toBeVisible();
  const list = page.locator('.clipboard-list');
  const scrollTop = () => list.evaluate((node) => node.scrollTop);
  for (const top of [0, 9000]) {
    await list.evaluate((node, top) => {
      node.scrollTop = top;
    }, top);
    if (top === 0) await expect.poll(scrollTop).toBe(0);
    else await expect.poll(scrollTop).toBeGreaterThan(8000);
    const id = 'new-history-' + top;
    await application.evaluate((_, id) => {
      const n = (globalThis as any).__nexlet;
      n.store.addClip({
        id,
        hash: id,
        kind: 'text',
        text: id,
        createdAt: Date.now() + 1000,
        favorite: false,
      });
      n.main.webContents.send('host-change', 'clips');
    }, id);
    const newest = page.locator(`[data-clip-id="${id}"]`);
    await expect(newest).toBeInViewport();
    await expect(newest).toHaveAttribute('aria-selected', 'true');
    await expect.poll(scrollTop).toBe(0);
  }
});

test('重新打开剪贴板时仅在当前筛选有新记录时回到顶部', async () => {
  const page = await application.firstWindow();
  const open = () => page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const search = page.getByLabel('搜索剪贴板');
  const text = page.getByRole('button', { name: '文本', exact: true });
  const list = page.locator('.clipboard-list');
  const scrollTop = () => list.evaluate((node) => node.scrollTop);
  const reopenAfterCopy = async (id: string) => {
    await page.getByRole('button', { name: '返回首页', exact: true }).click();
    await expect(page.locator('.launcher-input')).toBeVisible();
    await application.evaluate((_, id) => {
      const { store, main } = (globalThis as any).__nexlet;
      store.addClip({
        id,
        hash: id,
        kind: 'text',
        text: id,
        createdAt: Date.now(),
        favorite: false,
      });
      main.webContents.send('host-change', 'clips');
    }, id);
    await open();
    await expect(search).toHaveValue('history');
    await expect(text).toHaveAttribute('aria-pressed', 'true');
  };
  await application.evaluate(() => {
    const { store } = (globalThis as any).__nexlet;
    for (let i = 0; i < 100; i++) {
      const id = 'history-' + i;
      store.addClip({
        id,
        hash: id,
        kind: 'text',
        text: id,
        createdAt: Date.now(),
        favorite: false,
      });
    }
  });
  await open();
  await text.click();
  await search.fill('history');
  await expect(list.locator('[data-clip-id="history-99"]')).toBeInViewport();
  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const old = list.locator('[data-clip-id="history-0"]');
  await old.click();
  await expect(old).toHaveAttribute('aria-selected', 'true');

  await reopenAfterCopy('unrelated');
  await expect(old).toHaveAttribute('aria-selected', 'true');
  await expect(old).toBeInViewport();
  await expect.poll(scrollTop).toBeGreaterThan(0);

  await reopenAfterCopy('history-new');
  await expect(list.locator('.clip-item.selected')).toHaveAttribute('data-clip-id', 'history-new');
  await expect(list.locator('[data-clip-id="history-new"]')).toBeInViewport();
  await expect.poll(scrollTop).toBe(0);
});

test('图片异步加载及展开收起后重新测量行高，不覆盖相邻记录', async () => {
  const page = await application.firstWindow();
  const imagePath = await application.evaluate(
    () => ((globalThis as any).__nexlet.store.images as string) + '/' + 'a'.repeat(64) + '.png',
  );
  await copyFile(path.join(process.cwd(), 'assets/icon.png'), imagePath);
  await application.evaluate(({ nativeImage }, imagePath) => {
    const n = (globalThis as any).__nexlet,
      image = nativeImage.createFromPath(imagePath),
      size = image.getSize();
    for (let i = 0; i < 20; i++)
      n.store.addClip({
        id: 'image-text-' + i,
        hash: 'image-text-' + i,
        kind: 'text',
        text: 'following record ' + i,
        createdAt: Date.now() + i,
        favorite: false,
      });
    n.store.addClip({
      id: 'image',
      hash: 'image',
      kind: 'image',
      text: 'image',
      imagePath,
      thumbnail: image.resize({ width: 100 }).toDataURL(),
      width: size.width,
      height: size.height,
      createdAt: Date.now() + 100,
      favorite: false,
    });
  }, imagePath);
  await page.getByRole('button', { name: '剪贴板', exact: true }).first().click();
  const row = page.locator('[data-clip-id="image"]'),
    following = page.locator('[data-clip-id="image-text-19"]');
  await expect(row).toBeVisible();
  await expect
    .poll(() =>
      row
        .locator('img')
        .evaluate(
          (node) =>
            (node as HTMLImageElement).complete && (node as HTMLImageElement).naturalHeight > 0,
        ),
    )
    .toBe(true);
  const collapsed = await row.evaluate((node) => node.getBoundingClientRect().height);
  await row.getByRole('button', { name: '展开', exact: true }).click();
  await expect
    .poll(() => row.evaluate((node) => node.getBoundingClientRect().height))
    .toBeGreaterThan(collapsed + 100);
  await expect
    .poll(async () =>
      Math.abs(
        (await following.evaluate((node) => node.getBoundingClientRect().top)) -
          (await row.evaluate((node) => node.getBoundingClientRect().bottom)),
      ),
    )
    .toBeLessThan(2);
  await row.getByRole('button', { name: '收起', exact: true }).click();
  await expect
    .poll(() => row.evaluate((node) => node.getBoundingClientRect().height))
    .toBe(collapsed);
  await expect
    .poll(async () =>
      Math.abs(
        (await following.evaluate((node) => node.getBoundingClientRect().top)) -
          (await row.evaluate((node) => node.getBoundingClientRect().bottom)),
      ),
    )
    .toBeLessThan(2);
});
