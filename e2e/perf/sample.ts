import { z } from 'zod';

const coldEntrySchema = z.object({
  fcp: z.number(),
  lcp: z.number(),
  cls: z.number(),
  contentVisible: z.number(),
  usable: z.number(),
  totalBlockingTime: z.number(),
  longTasks: z.number(),
  assets: z.array(z.string()),
});

/** One renderer pass, written by `renderer.spec.ts` and aggregated by `scripts/perf.ts`. */
export const sampleSchema = z.object({
  cpuThrottle: z.number(),
  coldEntry: z.record(z.string(), coldEntrySchema),
  navigation: z.record(z.string(), z.number()),
  typing: z.record(z.string(), z.array(z.number())),
  flows: z.record(z.string(), z.number()),
  // Behavior that legitimately varies with timing, compared across renderers rather than asserted.
  observations: z.record(z.string(), z.string()),
  // Flows that broke, with the first line of their error.
  failures: z.record(z.string(), z.string()),
});
export type Sample = z.infer<typeof sampleSchema>;
export type ColdEntry = z.infer<typeof coldEntrySchema>;
