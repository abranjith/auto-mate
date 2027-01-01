import { Script } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { APP_HELLO, ValidationError } from '@automate/core';
import { PROTECTIVE_HEADERS } from '../../artifacts/artifact-bytes';
import { APP_CONTENT_HEADERS, buildAppDocument } from '../../mini-apps/app-document';
import { APP_HELPER } from '../../mini-apps/app-helper';

describe('buildAppDocument', () => {
  it.each(['<!doctype html>', '<!DOCTYPE HTML>', '\n  <!DocType  html >'])('adds the helper right after %j and changes nothing else', (doctype) => {
    const rest = '\r\n<html lang="fr">\n<p>é $& $1</p>\n</html>\n';
    expect(buildAppDocument(doctype + rest)).toBe(doctype + APP_HELPER + rest);
  });
  it('keeps the number of lines', () => {
    const html = '<!doctype html>\n<p>\n</p>\n';
    expect(buildAppDocument(html).split('\n')).toHaveLength(html.split('\n').length);
  });
  it('refuses a file without a doctype', () => expect(() => buildAppDocument('<p>x</p>')).toThrow(ValidationError));
});

describe('the helper', () => {
  const code = APP_HELPER.slice('<script>'.length, -'</script>'.length);
  it('is one script on one line that parses', () => {
    expect(APP_HELPER).toMatch(/^<script>[^\n]*<\/script>$/);
    expect(code).not.toContain('</script');
    expect(() => new Script(code)).not.toThrow();
  });
  it('says hello before it listens for anything the app does', () => expect(code.indexOf(APP_HELLO)).toBeLessThan(code.indexOf("addEventListener('error'")));
  it("never sends an error's message", () => expect(code).not.toMatch(/\w\.(?:message|stack)\b/));
});

it('sends every protective header unchanged, with the one that closes connections', () => {
  expect(APP_CONTENT_HEADERS).toEqual(PROTECTIVE_HEADERS);
  expect(APP_CONTENT_HEADERS['Connection-Allowlist']).toBe('()');
});
