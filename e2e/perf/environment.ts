import { installE2eEnvironment } from '@repo/config/e2e';

// The performance seed adds permanent demo designers and projects, so it gets
// its own stores instead of sharing the critical suite's database and index.
export const environment = installE2eEnvironment({
  DATABASE_URL_TEST: 'postgresql://tickif:tickif@localhost:5432/tickif_perf_test',
  REDIS_URL_TEST: 'redis://localhost:6379/11',
  TYPESENSE_COLLECTION_PREFIX: 'tickif_e2e_perf',
  R2_BUCKET: 'tickif-e2e-perf',
  E2E_WEB_MODE: 'production',
});
export const apiUrl = environment.BETTER_AUTH_URL;
export const webUrl = environment.PUBLIC_WEB_URL;
