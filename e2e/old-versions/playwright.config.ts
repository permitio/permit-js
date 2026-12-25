import { defineConfig } from '@playwright/test';

import config from '#e2e/playwright.config';

export default defineConfig({ ...config, testDir: import.meta.dirname, testIgnore: [] });
