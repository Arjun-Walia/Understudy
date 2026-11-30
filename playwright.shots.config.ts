import base from './playwright.config';

/** Not a test suite: regenerates docs/images from the current build. Run with `pnpm screenshots`. */
export default { ...base, testMatch: '**/*.shots.ts', timeout: 120_000, use: { trace: 'off' as const } };
