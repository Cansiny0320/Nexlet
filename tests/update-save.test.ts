import { expect, it, vi } from 'vite-plus/test';
import { registerUpdateSave, saveBeforeUpdate } from '../src/renderer/update-save';
it('旧页面保存结束后不移除同一函数的新注册', async () => {
  const save = vi.fn(async () => {});
  const unmount = registerUpdateSave(save);
  unmount();
  const remounted = registerUpdateSave(save);
  try {
    await Promise.resolve();
    await saveBeforeUpdate();
    expect(save).toHaveBeenCalledTimes(2);
  } finally {
    remounted();
  }
});
it('更新和卸载共用未完成的最后一次保存，离开页面后重试成功即可释放回调', async () => {
  let reject!: (error: Error) => void;
  const save = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  const remove = registerUpdateSave(save);
  remove();
  const pending = saveBeforeUpdate();
  const count = save.mock.calls.length;
  reject(Error('暂时无法保存'));
  await expect(pending).rejects.toThrow('暂时无法保存');
  save.mockResolvedValue(undefined);
  await saveBeforeUpdate();
  await saveBeforeUpdate();
  expect(count).toBe(1);
  expect(save).toHaveBeenCalledTimes(2);
});
it('离开稿纸页后仍等待尚未完成的保存', async () => {
  let finish!: () => void;
  const save = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const remove = registerUpdateSave(save);
  const complete = vi.fn();
  const pending = saveBeforeUpdate().then(complete);
  await Promise.resolve();
  expect(complete).not.toHaveBeenCalled();
  finish();
  await pending;
  expect(complete).toHaveBeenCalledOnce();
  save.mockResolvedValue(undefined);
  remove();
  await Promise.resolve();
});
it('离开页面时的保存失败不会在安装前被忽略', async () => {
  const save = vi.fn(async (): Promise<void> => {
    throw Error('保存冲突');
  });
  const remove = registerUpdateSave(save);
  remove();
  await Promise.resolve();
  await expect(saveBeforeUpdate()).rejects.toThrow('保存冲突');
  save.mockResolvedValue(undefined);
  remove();
  await Promise.resolve();
  await saveBeforeUpdate();
});
