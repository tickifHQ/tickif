import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { INTERACTION_EVENT_TYPE, searchProjectsResponseSchema } from '@repo/contracts';
import { and, db, eq, inArray, schema } from '@repo/db';
import { assertTestDb } from '@repo/db/testing';
import readiness from '../scripts/readiness';
import { apiUrl } from './environment';
import { demoProjectIds } from './routes';

/** A fixed 28-day view history, so the analytics chart draws the same series every run. */
async function seedProjectViews() {
  await assertTestDb();
  const isView = eq(schema.interactionEvent.type, INTERACTION_EVENT_TYPE.PROJECT_VIEW);
  await db
    .delete(schema.interactionEvent)
    .where(and(isView, inArray(schema.interactionEvent.projectId, [...demoProjectIds])));
  const day = 24 * 60 * 60 * 1000;
  const events = Array.from({ length: 28 }, (_, age) => {
    const createdAt = new Date(Date.now() - age * day);
    return Array.from({ length: 2 + ((age * 7) % 9) }, (_, index) => ({
      eventKey: randomUUID(),
      type: INTERACTION_EVENT_TYPE.PROJECT_VIEW,
      anonymousId: randomUUID(),
      projectId: demoProjectIds[index % 2]!,
      eventDay: createdAt.toISOString().slice(0, 10),
      createdAt,
    }));
  }).flat();
  await db.insert(schema.interactionEvent).values(events);
}

function run(args: string[]) {
  const result = spawnSync('pnpm', args, { cwd: resolve('..'), stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`pnpm ${args.join(' ')} failed`);
}

/**
 * Seeds the demo marketplace through the real media pipeline, then indexes it so
 * discovery pages render the same content for every run and renderer.
 */
export default async function setup() {
  await readiness();
  run(['--filter', '@repo/api', 'seed:demo']);
  run(['--filter', '@repo/worker', 'search:reindex']);
  await seedProjectViews();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const response = await fetch(`${apiUrl}/api/search?limit=24`);
    if (response.ok) {
      const { hits } = searchProjectsResponseSchema.parse(await response.json());
      const indexed = new Set(hits.map((hit) => hit.id));
      if (demoProjectIds.every((id) => indexed.has(id))) return;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Demo projects were not indexed for discovery');
}
