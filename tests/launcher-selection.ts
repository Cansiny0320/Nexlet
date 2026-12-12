import { test, type Locator, type Page } from '@playwright/test';

export async function observeLauncherSelection(page: Page) {
  const events = await page.evaluateHandle(() => {
    const samples: unknown[] = [];
    let position: Pick<MouseEvent, 'clientX' | 'clientY' | 'screenX' | 'screenY'> | undefined;
    const command = (node: EventTarget | null) =>
      node instanceof Element
        ? (node.closest('[data-command-id]')?.getAttribute('data-command-id') ?? node.tagName)
        : null;
    const record = (event?: Event) => {
      if (event instanceof MouseEvent && event.type === 'mousemove') {
        const { clientX, clientY, screenX, screenY } = event;
        position = { clientX, clientY, screenX, screenY };
      }
      samples.push({
        ms: Math.round(performance.now()),
        event: event?.type ?? 'selection',
        pointer: event instanceof MouseEvent ? position : undefined,
        movement: event instanceof MouseEvent ? [event.movementX, event.movementY] : undefined,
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
    return {
      stationaryMove(target: Element) {
        if (!position) throw Error('尚未记录鼠标位置');
        target.dispatchEvent(
          new MouseEvent('mousemove', { ...position, bubbles: true, movementX: 0, movementY: 0 }),
        );
      },
      finish() {
        record();
        observer.disconnect();
        for (const type of types) window.removeEventListener(type, record, true);
        return samples;
      },
    };
  });
  return {
    stationaryMove: (target: Locator) =>
      target.evaluate((element, trace) => trace.stationaryMove(element), events),
    async finish() {
      await test.info().attach('launcher-selection', {
        body: JSON.stringify(await events.evaluate((trace) => trace.finish())),
        contentType: 'application/json',
      });
      await events.dispose();
    },
  };
}
