import { apiUrl, webUrl } from './environment';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from '@playwright/test';
import { listProjectImagesResponseSchema, projectDetailResponseSchema } from '@repo/contracts';
import { clearPhoneLoginCodeLimits, phoneCode } from '../lib/auth';
import { createEditableProject, signInStudio } from './fixture';
import {
  capture,
  instrument,
  recordAssets,
  settle,
  takeInteractions,
  throttleCpu,
  timeNavigation,
  watchErrors,
} from './metrics';
import { demoDesigner, nextProject, routes, type Route } from './routes';
import type { Sample } from './sample';

const cpuThrottle = 4;
const viewport = { width: 1280, height: 800 };

type Session = { context: BrowserContext; page: Page; errors: string[] };

/**
 * One measurement pass against whichever production build is served. Every page
 * is throttled and instrumented; a broken flow, browser error or failed request
 * fails the pass after its sample is written.
 */
test('performance pass', async ({ browser }, testInfo) => {
  const sessions: Session[] = [];
  const open = async (storageState?: Awaited<ReturnType<BrowserContext['storageState']>>) => {
    const context = await browser.newContext({ baseURL: webUrl, viewport, storageState });
    await instrument(context);
    const page = await context.newPage();
    await throttleCpu(page, cpuThrottle);
    const session = { context, page, errors: watchErrors(page) };
    sessions.push(session);
    return session;
  };
  const studioState = await signedInState(browser, demoDesigner.phone, demoDesigner.organizationId);
  const sample: Sample = {
    cpuThrottle,
    coldEntry: {},
    navigation: {},
    typing: {},
    flows: {},
    observations: {},
    failures: {},
  };
  const editable = await createEditableProject();
  try {
    await test.step('warm the server caches without measuring', async () => {
      const { page } = await open(studioState);
      for (const route of Object.values(routes)) await page.goto(route.path);
    });

    await test.step('cold entry', async () => {
      for (const [name, route] of Object.entries(routes)) {
        const { page, context } = await open(route.signedIn ? studioState : undefined);
        const assets = recordAssets(page);
        await page.goto(route.path, { waitUntil: 'commit' });
        const metrics = await settle(page, route.ready);
        sample.coldEntry[name] = { ...metrics, assets: [...assets].sort() };
        await capture(page, testInfo, `cold-${name}`);
        await context.close();
      }
    });

    await test.step('warm client navigation, suspended navigation and back/forward', async () => {
      const { page } = await open(studioState);
      await page.goto(routes.dashboard.path);
      await settle(page, routes.dashboard.ready);
      const nav = page.getByRole('complementary');
      const go = async (name: string, link: string, route: Route) => {
        sample.navigation[name] = await timeNavigation(page, route.ready, () =>
          nav.getByRole('link', { name: link, exact: true }).click(),
        );
      };
      await go('dashboard → projects', 'Projects', routes.projects);
      await go('projects → analytics', 'Analytics', routes.analytics);
      await go('analytics → dashboard', 'Overview', routes.dashboard);
      sample.navigation['back to analytics'] = await timeNavigation(
        page,
        routes.analytics.ready,
        () => page.goBack(),
      );
      sample.navigation['forward to dashboard'] = await timeNavigation(
        page,
        routes.dashboard.ready,
        () => page.goForward(),
      );
      await capture(page, testInfo, 'navigation-forward');

      const visitor = await open();
      await visitor.page.goto(routes.home.path);
      await settle(visitor.page, routes.home.ready);
      sample.navigation['home → designers'] = await timeNavigation(
        visitor.page,
        routes.designers.ready,
        () => visitor.page.getByRole('link', { name: 'Designers', exact: true }).first().click(),
      );
      sample.navigation['back to home'] = await timeNavigation(
        visitor.page,
        routes.home.ready,
        () => visitor.page.goBack(),
      );

      // Holding the navigation payload suspends the route transition. What the
      // page shows meanwhile is recorded for comparison; the reveal is required.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const isNextProject = (url: URL) => url.pathname === nextProject.path;
      let heldRequests = 0;
      await visitor.page.route(isNextProject, async (route) => {
        if (!(await route.request().headerValue('next-router-prefetch'))) {
          heldRequests++;
          await held;
        }
        await route.continue();
      });
      await visitor.page.goto(routes.project.path);
      await settle(visitor.page, routes.project.ready);
      const link = visitor.page.locator(`a[href="${nextProject.path}"]`).first();
      await link.scrollIntoViewIfNeeded();
      const reveal = timeNavigation(visitor.page, nextProject.ready, () => link.click());
      await expect.poll(() => heldRequests).toBe(1);
      await visitor.page.waitForTimeout(1000);
      sample.observations['held project navigation'] = await visitor.page.evaluate((next) => {
        const url = location.pathname === next ? 'next URL' : 'previous URL';
        const main = document.querySelector('main');
        const shown = main?.querySelector('[aria-busy="true"]')
          ? 'loading skeleton'
          : main?.querySelector('h1')
            ? 'previous project'
            : 'empty main';
        return `${url}, ${shown}`;
      }, nextProject.path);
      await capture(visitor.page, testInfo, 'suspended-navigation-held');
      release();
      await reveal;
      await visitor.page.unroute(isNextProject);
      await capture(visitor.page, testInfo, 'suspended-navigation-revealed');
      sample.navigation['back to project'] = await timeNavigation(
        visitor.page,
        routes.project.ready,
        () => visitor.page.goBack(),
      );
    });

    await test.step('typing into the country filter and the project editor', async () => {
      const { page } = await open();
      await page.goto(routes.login.path);
      await settle(page, routes.login.ready);
      await page.getByRole('button', { name: /^Country code/ }).click();
      const search = page.getByPlaceholder('Search countries...');
      await expect(search).toBeFocused();
      await takeInteractions(page);
      await search.pressSequentially('united kingdom', { delay: 120 });
      await expect(page.getByRole('menuitem', { name: /United Kingdom/ })).toBeVisible();
      sample.typing['country filter (~240 rows)'] = await takeInteractions(page);
      await capture(page, testInfo, 'typing-country-filter');

      const studio = await open(studioState);
      await studio.page.goto(routes.editor.path);
      await settle(studio.page, routes.editor.ready);
      const name = await projectNameField(studio.page);
      await name.click();
      await name.press('End');
      await takeInteractions(studio.page);
      await name.pressSequentially(' with study room', { delay: 120 });
      sample.typing['project editor name'] = await takeInteractions(studio.page);
      await capture(studio.page, testInfo, 'typing-project-editor');
    });

    await test.step('flows', async () => {
      const visitor = await open();
      await flow('sign in with phone OTP', visitor.page, async () => {
        const { page } = visitor;
        await page.goto(routes.login.path);
        await settle(page, routes.login.ready);
        await signInWithOtp(page, demoDesigner.phone);
        await expect(
          page.getByRole('heading', { level: 1, name: 'Choose your studio' }),
        ).toBeVisible();
        await capture(page, testInfo, 'flow-sign-in');
      });

      const owner = await signedInState(
        browser,
        editable.owner.phoneNumber!,
        editable.organizationId,
      );
      const { page, context } = await open(owner);
      await page.goto(`/designer/projects/upload?projectId=${editable.projectId}`);
      const projectName = await projectNameField(page);
      await expect(projectName).toHaveValue(editable.title);

      await flow('edit project form and save notice', page, async () => {
        const title = `${editable.title} (renamed)`;
        await projectName.fill(title);
        await page.getByRole('button', { name: 'Save as draft', exact: true }).click();
        await expect(page.getByText('Draft saved.', { exact: true })).toBeVisible();
        await capture(page, testInfo, 'flow-save-notice');
        const saved = await context.request.get(`${apiUrl}/api/projects/${editable.projectId}`);
        expect(projectDetailResponseSchema.parse(await saved.json()).title).toBe(title);
      });

      await flow('drag-and-drop photo reorder', page, async () => {
        const grid = await openStep(
          page,
          'Step 4 Project images',
          page.getByRole('list', { name: 'Living room photos' }),
        );
        await grid.scrollIntoViewIfNeeded();
        await expect(grid.getByRole('listitem')).toHaveCount(3);
        const photos = grid.getByRole('button', { name: /^Open Image/ });
        const from = (await photos.nth(0).boundingBox())!;
        const to = (await photos.nth(2).boundingBox())!;
        await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
        await page.mouse.down();
        await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 20 });
        await page.mouse.up();
        const [first, second, third] = editable.photoIds;
        await expect
          .poll(async () => {
            const response = await context.request.get(
              `${apiUrl}/api/projects/${editable.projectId}/images`,
            );
            return listProjectImagesResponseSchema
              .parse(await response.json())
              .items.map((image) => image.id);
          })
          .toEqual([second, third, first]);
        await capture(page, testInfo, 'flow-reorder');
      });

      await flow('dialog: preview and cancel', page, async () => {
        await page.getByRole('button', { name: 'Preview & Submit Project' }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toBeVisible();
        await capture(page, testInfo, 'flow-dialog');
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      });

      await flow('logo upload and crop', page, async () => {
        await page.goto('/designer/portfolio');
        await page
          .getByLabel('Portfolio logo file')
          .setInputFiles(
            resolve('../apps/web/public/images/home-hero/bright-kitchen-living-room.jpg'),
          );
        const crop = page.getByRole('dialog', { name: 'Crop logo' });
        await expect(crop).toBeVisible();
        const zoom = crop.getByRole('slider', { name: 'Logo zoom' });
        await expect(zoom).toBeVisible();
        for (let step = 0; step < 10; step++) await zoom.press('ArrowRight');
        const image = (await crop.getByRole('img', { name: 'Logo being cropped' }).boundingBox())!;
        await page.mouse.move(image.x + image.width / 2, image.y + image.height / 2);
        await page.mouse.down();
        await page.mouse.move(image.x + image.width / 2 + 40, image.y + image.height / 2 + 20, {
          steps: 5,
        });
        await page.mouse.up();
        await capture(page, testInfo, 'flow-crop');
        const committed = page.waitForResponse(
          (response) =>
            response.request().method() === 'POST' &&
            response.url().endsWith('/api/profiles/me/portfolio/logo/commit'),
        );
        await crop.getByRole('button', { name: 'Save logo' }).click();
        expect((await committed).ok()).toBeTruthy();
        await expect(crop).toHaveCount(0);
      });

      const studio = await open(studioState);
      await studio.page.goto(routes.analytics.path);
      await settle(studio.page, routes.analytics.ready);

      await flow('chart tooltip', studio.page, async () => {
        const chart = studio.page.getByRole('img', {
          name: 'Project views during the selected period',
        });
        const box = (await chart.boundingBox())!;
        await studio.page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2);
        await expect(studio.page.locator('.recharts-tooltip-wrapper')).toContainText(/view/i);
        await capture(studio.page, testInfo, 'flow-chart-tooltip');
      });

      await flow('account menu and confirmation dialog', studio.page, async () => {
        await studio.page
          .getByRole('button', { name: `Open account menu for ${demoDesigner.name}` })
          .click();
        const menu = studio.page.getByRole('menu');
        await expect(menu).toBeVisible();
        await capture(studio.page, testInfo, 'flow-menu');
        await menu.getByRole('menuitem', { name: 'Log out', exact: true }).click();
        const confirm = studio.page.getByRole('dialog', { name: 'Log out of this device?' });
        await expect(confirm).toBeVisible();
        await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(confirm).toHaveCount(0);
      });

      await flow('date range menu and transition', studio.page, async () => {
        await studio.page.getByRole('button', { name: 'Analytics period: last 30 days' }).click();
        const menu = studio.page.getByRole('menu');
        await expect(menu).toBeVisible();
        await capture(studio.page, testInfo, 'flow-date-range-menu');
        await menu.getByRole('menuitemradio', { name: 'Last 7 days' }).click();
        await expect(studio.page).toHaveURL(/[?&]days=7\b/);
        await expect(
          studio.page.getByRole('button', { name: 'Analytics period: last 7 days' }),
        ).toBeEnabled();
        await expect(menu).toHaveCount(0);
      });
    });

    await writeFile(testInfo.outputPath('sample.json'), `${JSON.stringify(sample, null, 2)}\n`);
    expect(sample.failures, 'broken flows').toEqual({});
    const errors = sessions.flatMap((session) => session.errors);
    expect(errors, 'browser errors and failed requests').toEqual([]);
  } catch (error) {
    for (const [index, { page }] of sessions.entries())
      if (!page.isClosed()) {
        await capture(page, testInfo, `failure-page-${index}`);
        await testInfo.attach(`failure-page-${index}-url`, { body: page.url() });
      }
    throw error;
  } finally {
    await Promise.all(sessions.map((session) => session.context.close()));
    await editable.cleanup();
  }

  /** A broken flow is recorded with a screenshot; the pass still fails after the remaining measurements. */
  async function flow(name: string, page: Page, run: () => Promise<void>) {
    await test.step(name, async () => {
      const started = Date.now();
      try {
        await run();
        sample.flows[name] = Date.now() - started;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        sample.failures[name] = stripVTControlCharacters(message).split('\n')[0]!;
        await capture(page, testInfo, `failed-${name.replace(/\W+/g, '-')}`);
      }
    });
  }
});

async function signedInState(browser: Browser, phone: string, organizationId: string) {
  const context = await browser.newContext({ baseURL: webUrl });
  await signInStudio(context, phone, organizationId);
  const state = await context.storageState();
  await context.close();
  return state;
}

/**
 * Opens an editor step once the project has loaded; loading can re-collapse a
 * step, so a click that lands too early is retried.
 */
async function openStep(page: Page, step: string, content: Locator) {
  await expect(page.getByText(/\d+ photos? added/).first()).toBeVisible();
  await expect(async () => {
    if (!(await content.isVisible())) await page.getByRole('button', { name: step }).click();
    await expect(content).toBeVisible({ timeout: 2000 });
  }).toPass();
  return content;
}

const projectNameField = (page: Page) =>
  openStep(page, 'Step 3 Project metadata', page.getByLabel('Project name', { exact: true }));

async function signInWithOtp(page: Page, phoneNumber: string) {
  await clearPhoneLoginCodeLimits(phoneNumber);
  await page.getByPlaceholder('9123456789').fill(phoneNumber.replace(/^\+91/, ''));
  await page.getByRole('button', { name: 'Get OTP', exact: true }).click();
  const code = page.getByRole('textbox', { name: 'OTP digit 1', exact: true });
  await expect(code).toBeVisible();
  // A complete code submits itself.
  await code.fill(await phoneCode(phoneNumber));
}
