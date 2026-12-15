// Modified by Clickwhisper contributors, 2026: links go to this project's repository, not to the original website.

/** This project's repository. */
export const REPO_URL = 'https://github.com/Veviloos/clickwhisper-extension';

/** The project's page (`/docs` is the README's help). The place is kept for the callers; nothing is tracked. */
export const websiteUrl = (path: '/' | '/docs', _place: 'side-panel' | 'settings' | 'about') =>
  path === '/docs' ? `${REPO_URL}#readme` : REPO_URL;
