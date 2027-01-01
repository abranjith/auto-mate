import { describe, expect, it } from 'vitest';
import { MAX_APP_NAME_CHARS, MiniAppNotReadyError, appNameProblem, describeAppSending, describeOpenProblem, type AppProblem } from '../../index';

describe('describeOpenProblem', () => {
  it.each<[AppProblem, string]>([
    [{ kind: 'error', errorName: 'TypeError', line: 12 }, 'The app stopped with an error (TypeError) on line 12.'],
    [{ kind: 'error' }, 'The app stopped with an error.'],
    [{ kind: 'rejection', errorName: 'RangeError' }, 'Something in the app failed while it was opening (RangeError).'],
    [{ kind: 'blocked', directive: 'connect-src' }, 'The app tried to use something that is not allowed here (connect-src).'],
    [{ kind: 'blocked', line: 3 }, 'The app tried to use something that is not allowed here on line 3.'],
    [{ kind: 'timeout' }, 'The app did not finish opening within 10 seconds.'],
    [{ kind: 'left' }, 'The app tried to open another page, so it was closed.'],
  ])('%j', (problem, words) => expect(describeOpenProblem(problem)).toBe(words));
});

it('says what is sent, and to whom, in the approved words', () => {
  expect(describeAppSending('Acme')).toBe("The app's current file and what you write here are sent to Acme. What you saved in the app is not sent.");
});

it.each([['', 'Give the app a name.'], ['  ', 'Give the app a name.'], ['n'.repeat(MAX_APP_NAME_CHARS + 1), 'The name can be at most 80 characters.'], [` ${'n'.repeat(MAX_APP_NAME_CHARS)} `, null], ['Tips', null]])('checks the name %j', (name, problem) => expect(appNameProblem(name)).toBe(problem));

it.each([[1, 'tried once'], [3, 'tried 3 times']])('says how often the AI tried: %i', (attempts, words) => expect(new MiniAppNotReadyError(attempts).message).toContain(words));
