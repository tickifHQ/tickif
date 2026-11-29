import { readFile } from 'node:fs/promises';
import type { BrowserContext } from '@playwright/test';
import { expect } from '@playwright/test';
import { db, eq, schema } from '@repo/db';
import { deleteObject, putObject } from '@repo/storage';
import { createProjectVersionFixture } from '../lib/project-version-fixtures';
import { signInPhone } from '../lib/auth';
import { apiUrl, webUrl } from './environment';

export async function signInStudio(
  context: BrowserContext,
  phoneNumber: string,
  organizationId: string,
) {
  await signInPhone(context, phoneNumber);
  const active = await context.request.post(`${apiUrl}/api/auth/organization/set-active`, {
    headers: { origin: webUrl },
    data: { organizationId },
  });
  expect(active.ok()).toBeTruthy();
}

/**
 * A disposable draft with three real photos for the flows that write data, so
 * every run starts from the same state and the demo seed stays untouched.
 */
export async function createEditableProject() {
  const fixture = await createProjectVersionFixture();
  const keys: string[] = [];
  try {
    const projectId = fixture.target.id;
    const photos = await db
      .select()
      .from(schema.projectImage)
      .where(eq(schema.projectImage.projectId, projectId));
    const names = ['warm-pendant-living-room', 'bright-kitchen-living-room', 'neutral-living-room'];
    for (const [index, photo] of photos.entries()) {
      const key = `perf/${projectId}/${index}.jpg`;
      keys.push(key);
      await putObject({
        key,
        body: await readFile(
          new URL(`../../apps/web/public/images/home-hero/${names[index]}.jpg`, import.meta.url),
        ),
        contentType: 'image/jpeg',
      });
      await db
        .update(schema.projectImage)
        .set({
          sortOrder: index,
          width: 1200,
          height: 900,
          derivatives: [{ key, variant: 'thumb', format: 'jpeg', width: 1200, height: 900 }],
        })
        .where(eq(schema.projectImage.id, photo.id));
    }
    await db
      .update(schema.project)
      .set({ status: 'draft', coverImageId: photos[0]!.id })
      .where(eq(schema.project.id, projectId));
    await db
      .update(schema.projectRoom)
      .set({ name: 'Living room' })
      .where(eq(schema.projectRoom.projectId, projectId));
    return {
      projectId,
      title: fixture.target.title,
      photoIds: photos.map((photo) => photo.id),
      owner: fixture.owner,
      organizationId: fixture.organization.id,
      async cleanup() {
        await Promise.all(keys.map((key) => deleteObject(key)));
        await fixture.cleanup();
      },
    };
  } catch (error) {
    await Promise.all(keys.map((key) => deleteObject(key)));
    await fixture.cleanup();
    throw error;
  }
}
