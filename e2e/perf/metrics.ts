import type { BrowserContext, Page, TestInfo } from '@playwright/test';

/** Content that proves a route rendered: a CSS selector, optionally with text, at a path. */
export type Ready = { selector: string; text?: string; path?: string };

type Interval = { start: number; end: number };
type EventEntry = { interactionId: number; duration: number };
type PerfState = {
  lcp: number;
  cls: number;
  fcp: number;
  longTasks: Interval[];
  events: EventEntry[];
  lastNavigation: number;
  until(ready: Ready): Promise<number>;
};
type PerfWindow = Window & { __perf: PerfState };

/**
 * Installed before any page script. Records paint, layout-shift, long-task and
 * Event Timing entries, and resolves `until` on the first frame showing content.
 */
function installObservers() {
  const state = {
    lcp: 0,
    cls: 0,
    fcp: 0,
    longTasks: [] as Interval[],
    events: [] as EventEntry[],
    lastNavigation: 0,
    until(ready: Ready) {
      const visible = () => {
        if (ready.path && location.pathname !== ready.path) return false;
        for (const element of document.querySelectorAll(ready.selector)) {
          const box = element.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          if (ready.text && !element.textContent?.includes(ready.text)) continue;
          return true;
        }
        return false;
      };
      return new Promise<number>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error(`Content never appeared: ${JSON.stringify(ready)}`)),
          30_000,
        );
        const check = () => {
          if (!visible()) return requestAnimationFrame(check);
          clearTimeout(timeout);
          resolve(performance.now());
        };
        check();
      });
    },
  };
  (window as unknown as PerfWindow).__perf = state;
  // Client navigations start at a click or a history traversal.
  const mark = () => (state.lastNavigation = performance.now());
  addEventListener('click', mark, { capture: true });
  addEventListener('popstate', mark, { capture: true });
  const observe = (type: string, onEntry: (entry: PerformanceEntry) => void, extra = {}) =>
    new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({
      type,
      buffered: true,
      ...extra,
    });
  observe('paint', (entry) => {
    if (entry.name === 'first-contentful-paint') state.fcp = entry.startTime;
  });
  observe('largest-contentful-paint', (entry) => {
    state.lcp = entry.startTime;
  });
  // Cumulative Layout Shift: the largest session window (gap < 1s, span < 5s).
  let windowValue = 0;
  let windowStart = 0;
  let windowLast = 0;
  observe('layout-shift', (entry) => {
    const shift = entry as PerformanceEntry & { value: number; hadRecentInput: boolean };
    if (shift.hadRecentInput) return;
    if (
      windowValue &&
      (shift.startTime - windowLast > 1000 || shift.startTime - windowStart > 5000)
    )
      windowValue = 0;
    if (!windowValue) windowStart = shift.startTime;
    windowValue += shift.value;
    windowLast = shift.startTime;
    state.cls = Math.max(state.cls, windowValue);
  });
  observe('longtask', (entry) => {
    state.longTasks.push({ start: entry.startTime, end: entry.startTime + entry.duration });
  });
  observe(
    'event',
    (entry) => {
      const event = entry as PerformanceEntry & { interactionId: number };
      if (event.interactionId)
        state.events.push({ interactionId: event.interactionId, duration: event.duration });
    },
    { durationThreshold: 16 },
  );
}

/** Fails a run on any browser error or failed request instead of measuring a broken page. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? 'failed';
    // Next cancels in-flight RSC prefetches and images when a navigation supersedes them.
    if (failure === 'net::ERR_ABORTED') return;
    errors.push(`requestfailed: ${request.method()} ${request.url()} ${failure}`);
  });
  page.on('response', (response) => {
    if (response.status() >= 400)
      errors.push(`http ${response.status()}: ${response.request().method()} ${response.url()}`);
  });
  return errors;
}

export async function instrument(context: BrowserContext) {
  await context.addInitScript(installObservers);
}

export async function throttleCpu(page: Page, rate: number) {
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate });
}

/** Records every static asset a page requests, for the bundle report. */
export function recordAssets(page: Page) {
  const assets = new Set<string>();
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/_next/static/')) assets.add(path);
  });
  return assets;
}

const contentShown = (page: Page, ready: Ready) =>
  page.evaluate((ready) => (window as unknown as PerfWindow).__perf.until(ready), ready);

/** Milliseconds from the click or history traversal `act` performs to the next route's content. */
export async function timeNavigation(page: Page, ready: Ready, act: () => Promise<unknown>) {
  const shown = contentShown(page, ready);
  // Surface a failed action rather than the probe timing out behind it.
  shown.catch(() => undefined);
  await act();
  const end = await shown;
  return end - (await page.evaluate(() => (window as unknown as PerfWindow).__perf.lastNavigation));
}

/**
 * Time to usable content: the later of the first frame showing the route's
 * content and the end of the last long task before the main thread stays quiet
 * for `quietMs`. Total blocking time sums long-task time over 50ms in that span.
 */
export async function settle(page: Page, ready: Ready, quietMs = 2000) {
  const content = await contentShown(page, ready);
  const deadline = Date.now() + 30_000;
  for (;;) {
    const state = await page.evaluate(() => {
      const perf = (window as unknown as PerfWindow).__perf;
      return {
        now: performance.now(),
        lastTaskEnd: Math.max(0, ...perf.longTasks.map((task) => task.end)),
      };
    });
    if (state.now - Math.max(content, state.lastTaskEnd) >= quietMs) break;
    if (Date.now() > deadline) throw new Error('Main thread never went quiet');
    await page.waitForTimeout(250);
  }
  return page.evaluate((content) => {
    const perf = (window as unknown as PerfWindow).__perf;
    const usable = Math.max(content, ...perf.longTasks.map((task) => task.end));
    const blocking = perf.longTasks
      .filter((task) => task.start >= perf.fcp && task.end <= usable)
      .reduce((total, task) => total + Math.max(0, task.end - task.start - 50), 0);
    return {
      fcp: perf.fcp,
      lcp: perf.lcp,
      cls: perf.cls,
      contentVisible: content,
      usable,
      totalBlockingTime: blocking,
      longTasks: perf.longTasks.length,
    };
  }, content);
}

/** INP-style latency per interaction: the longest event entry sharing an interactionId. */
export async function takeInteractions(page: Page) {
  return page.evaluate(() => {
    const perf = (window as unknown as PerfWindow).__perf;
    const byInteraction = new Map<number, number>();
    for (const event of perf.events)
      byInteraction.set(
        event.interactionId,
        Math.max(byInteraction.get(event.interactionId) ?? 0, event.duration),
      );
    perf.events = [];
    return [...byInteraction.values()];
  });
}

/** Saves a viewport screenshot beside the pass's sample for review. */
export async function capture(page: Page, testInfo: TestInfo, name: string) {
  await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
}
