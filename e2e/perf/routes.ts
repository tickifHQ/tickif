import type { Ready } from './metrics';

// Fixed ids, organization and phone from the demo seed (apps/api/src/scripts/seed-demo/data.ts).
export const demoDesigner = {
  phone: '+919800000101',
  organizationId: 'seed-org-studio-meraki',
  name: 'Priya Nair',
} as const;
export const demoProjectIds = [
  'e5eed001-0000-4000-8000-000000000001',
  'e5eed001-0000-4000-8000-000000000002',
  'e5eed001-0000-4000-8000-000000000003',
  'e5eed001-0000-4000-8000-000000000004',
] as const;

export type Route = { path: string; ready: Ready; signedIn: boolean };

const route = (path: string, ready: Omit<Ready, 'path'>, signedIn = false): Route => ({
  path,
  ready: { ...ready, path: path.split('?')[0]! },
  signedIn,
});

/** Main public and signed-in entries, each with the content that makes it usable. */
export const routes = {
  home: route('/', { selector: 'h1', text: 'Inspire from' }),
  project: route(`/projects/${demoProjectIds[0]}`, {
    selector: 'h1',
    text: 'Modern 3 BHK in HSR Layout',
  }),
  designers: route('/designers', { selector: 'input[type="search"]' }),
  login: route('/login', { selector: 'button', text: 'Get OTP' }),
  dashboard: route('/designer/dashboard', { selector: 'h1', text: 'Welcome' }, true),
  projects: route('/designer/projects', { selector: 'a[href$="/edit"]' }, true),
  analytics: route(
    '/designer/analytics',
    { selector: '[aria-label="Project views during the selected period"] svg' },
    true,
  ),
  leads: route('/designer/leads', { selector: 'main', text: 'No leads found' }, true),
  editor: route(
    `/designer/projects/upload?projectId=${demoProjectIds[0]}`,
    { selector: '[role="combobox"]', text: 'HSR Layout' },
    true,
  ),
} satisfies Record<string, Route>;

/** Linked from the first project's page; the target of the held Suspense navigation. */
export const nextProject = route(`/projects/${demoProjectIds[1]}`, {
  selector: 'h1',
  text: 'Scandinavian 2 BHK in Whitefield',
});
