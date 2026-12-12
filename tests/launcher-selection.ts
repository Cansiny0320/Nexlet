import { test, type Page } from '@playwright/test';

export async function observeLauncherSelection(page: Page) {
  const events = await page.evaluateHandle(() => {
    const samples: unknown[] = [];
    const command = (node: EventTarget | null) =>
      node instanceof Element
        ? (node.closest('[data-command-id]')?.getAttribute('data-command-id') ?? node.tagName)
        : null;
    const record = (event?: Event) => {
      const pointer =
        event instanceof MouseEvent
          ? [
              event.clientX,
              event.clientY,
              event.screenX,
              event.screenY,
              event.movementX,
              event.movementY,
            ]
          : undefined;
      samples.push({
        ms: Math.round(performance.now()),
        event: event?.type ?? 'selection',
        pointer,
        bounds: [screenX, screenY, innerHeight],
        target: event && command(event.target),
        focus: command(document.activeElement),
        selected: command(document.querySelector('[data-command-id][aria-current]')),
      });
      if (samples.length > 48) samples.shift();
    };
    const types = ['mousemove', 'click', 'focusin', 'keydown', 'input', 'resize'];
    for (const type of types) window.addEventListener(type, record, true);
    const observer = new MutationObserver(() => record());
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-current'],
    });
    record();
    return () => {
      record();
      observer.disconnect();
      for (const type of types) window.removeEventListener(type, record, true);
      return samples;
    };
  });
  return async () => {
    await test.info().attach('launcher-selection', {
      body: JSON.stringify(await events.evaluate((stop) => stop())),
      contentType: 'application/json',
    });
    await events.dispose();
  };
}
