import { afterEach, expect, it } from 'vite-plus/test';
import { setLocale } from '../src/shared/i18n';
import { fileKind, fileTarget } from '../src/renderer/file-kind';

afterEach(() => setLocale('zh-CN'));

it('uses the last extension and gives folder names precedence', () => {
  expect(fileKind('report.PDF', true).kind).toBe('folder');
  expect(fileKind('backup.TAR.GZ', false)).toMatchObject({
    kind: 'archive',
    label: '压缩包 (.gz)',
  });
  expect(fileKind('folder.name.TsX', false).kind).toBe('code');
  expect(fileKind('README', false).label).toBe('文件');
  expect(fileKind('name.', false).label).toBe('文件');
  expect(fileKind('.gitignore', false)).toMatchObject({ kind: 'unknown', label: 'GITIGNORE 文件' });
});

it('updates file labels when switching languages in the same window', () => {
  expect(fileKind('photo.JPG', false).label).toBe('图片 (.jpg)');
  setLocale('en');
  expect(fileKind('photo.JPG', false).label).toBe('Image (.jpg)');
  expect(fileKind('notes', true).label).toBe('Folder');
  expect(fileKind('data.raw', false).label).toBe('RAW file');
});

it('opens macOS application bundles without changing ordinary folder or file behavior', () => {
  const app = { name: 'Calculator.app', directory: true };
  expect(fileTarget(app, true)).toMatchObject({
    kind: 'app',
    label: '应用程序',
    browse: false,
    actionLabel: '打开应用',
  });
  expect(fileTarget(app, false)).toMatchObject({ kind: 'folder', browse: true });
  expect(fileTarget({ name: 'Demo.APP', directory: true }, true).browse).toBe(false);
  expect(fileTarget({ name: 'Demo.app.backup', directory: true }, true).browse).toBe(true);
  expect(fileTarget({ ...app, directory: false }, true)).toMatchObject({
    browse: false,
    actionLabel: '打开文件',
  });
});
