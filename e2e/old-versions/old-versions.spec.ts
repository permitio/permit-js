import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect } from '@playwright/test';

import {
  addFrame,
  test as base,
  bundle,
  call,
  login,
  webkitWithoutPartitions,
} from '#e2e/fixtures';
import { APP, EMBED, ENV_ID, redirect, type Resources } from '#e2e/stand-in';

// The message of the logout page has no `success`, which is a field of the login page's message.
const VERSIONS = ['0.5.2', '0.5.4', '0.7.0'];
const ELEMENT = `${EMBED}/people?envId=${ENV_ID}`;

const test = base.extend<object, { resources: Resources }>({
  resources: [
    async ({ resources }, use) => {
      const folder = mkdtempSync(join(tmpdir(), 'permit-js-old-versions-'));
      try {
        const packages = VERSIONS.map(
          (version) => `v${version}@npm:@permitio/permit-js@${version}`,
        );
        const flags = ['--ignore-scripts', '--no-audit', '--no-fund', '--prefix', folder];
        execFileSync('npm', ['install', ...flags, ...packages], { stdio: 'pipe' });
        const scripts = { ...resources.scripts };
        for (const version of VERSIONS) {
          const sdk = join(folder, 'node_modules', `v${version}`);
          const code = await bundle('customer/require.cjs', sdk);
          // Version 0.5 knows no other deployment than Permit's cloud. The stand-in is one here.
          scripts[version] = code.replaceAll(/permit(\\?)\.io/gu, 'permit$1.test');
        }
        await use({ ...resources, scripts });
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
});

test.skip(
  ({ browserName }) => browserName === 'webkit' && webkitWithoutPartitions,
  'This WebKit build keeps no cookie from a frame of another site.',
);

for (const version of VERSIONS) {
  test(`version ${version} logs out with the logout page, and then logs another user in`, async ({
    page,
    standIn,
  }) => {
    await page.goto(`${APP}/?load=${version}`);
    const loggedOut = await page.evaluateHandle(() => {
      const state = { isHeard: false };
      globalThis.addEventListener('message', ({ data }) => {
        if (data.message_type === 'logged_out') state.isHeard = true;
      });
      return state;
    });
    const options = { loginUrl: '/login', tenant: 'east' };
    expect(await login(page, 'cookie', options)).toEqual({ value: true });
    await expect(await addFrame(page, ELEMENT)).toHaveText('alice in east');

    expect(await call(page, 'logout')).toEqual({ value: true });
    // Version 0.5 does not wait for the page.
    await expect.poll(() => loggedOut.jsonValue()).toEqual({ isHeard: true });
    await expect(await addFrame(page, ELEMENT)).toHaveText('no session');

    standIn.once(`GET ${APP}/login`, redirect(standIn.loginAddress('bob', 'west')));
    expect(await login(page, 'cookie', options)).toEqual({ value: true });
    await expect(await addFrame(page, ELEMENT)).toHaveText('bob in west');
  });
}
