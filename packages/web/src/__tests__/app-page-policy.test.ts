import { expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { APP_FRAME_POLICY } from '@automate/core';

const html = readFileSync(path.join(import.meta.dirname, '..', '..', 'index.html'), 'utf8');

it('carries the frame policy once, before any script can run', () => {
  const page = new DOMParser().parseFromString(html, 'text/html');
  const tags = [...page.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')];
  expect(tags.map((tag) => tag.getAttribute('content'))).toEqual([APP_FRAME_POLICY]);
  expect(html.indexOf('http-equiv')).toBeLessThan(html.indexOf('<script'));
  expect(html.indexOf('http-equiv')).toBeGreaterThan(-1);
});
