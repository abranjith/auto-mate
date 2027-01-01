// The page an app's frame loads, and the headers it is sent with (FEAT-125).
//
// THE ONLY MODULE THAT TURNS A STORED APP INTO A PAGE. There is no static file
// route for apps. The headers are those of every other generated page: no
// network, no form target, scripts only, and, in Chromium browsers, no way to
// connect or move elsewhere (`Connection-Allowlist`).

import { APP_DOCTYPE, ValidationError } from '@automate/core';
import type { Response } from 'express';
import { PROTECTIVE_HEADERS } from '../artifacts/artifact-bytes';
import { APP_HELPER } from './app-helper';

/** Sent with every response of an app content route, also with an error. */
export const APP_CONTENT_HEADERS: Readonly<Record<string, string>> = PROTECTIVE_HEADERS;

/**
 * Add the helper to an app's file, directly after the doctype, and change nothing else.
 * @param html The file exactly as it is stored.
 * @returns The page to serve. Its line numbers are the stored file's.
 * @throws ValidationError when the file does not start with a doctype, which a stored app always does.
 */
export function buildAppDocument(html: string): string {
  const doctype = APP_DOCTYPE.exec(html)?.[0];
  if (doctype === undefined) throw new ValidationError('This app file is not a complete page, so it cannot be opened.');
  return `${doctype}${APP_HELPER}${html.slice(doctype.length)}`;
}

/**
 * Send an app's page. The caller sets `APP_CONTENT_HEADERS` first, before anything can fail.
 * @param response The Express response.
 * @param html The file exactly as it is stored.
 */
export function sendAppDocument(response: Response, html: string): void {
  const page = buildAppDocument(html);
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(page);
}
