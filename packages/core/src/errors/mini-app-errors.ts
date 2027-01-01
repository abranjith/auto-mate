import { AutoMateError } from './automate-error';
import { ERROR_CODES } from './error-codes';
import { MAX_APP_DATA_BYTES } from '../mini-apps/limits';

/** The app does not exist, or the person deleted it. */
export class MiniAppNotFoundError extends AutoMateError { constructor() { super(ERROR_CODES.MINI_APP_NOT_FOUND, 'This app was not found. It may have been deleted. Open Apps to choose another.'); } }
/** The app has no version with this number. */
export class MiniAppVersionNotFoundError extends AutoMateError { constructor(versionNumber: number) { super(ERROR_CODES.MINI_APP_VERSION_NOT_FOUND, `This app has no version ${versionNumber}. Reload the page to see its versions.`); } }
/** An app can only be kept after it opened without errors in the person's browser. */
export class MiniAppNotCheckedError extends AutoMateError { constructor() { super(ERROR_CODES.MINI_APP_NOT_CHECKED, 'This app has not opened without errors yet. Try it first, then keep it.'); } }
/** The app got a newer version after this copy was made or looked at. */
export class MiniAppChangedError extends AutoMateError {
  constructor(message: string) { super(ERROR_CODES.MINI_APP_CHANGED, message); }
  static sinceTheRun(): MiniAppChangedError { return new MiniAppChangedError('This app changed since this version was made, so it cannot be kept. Choose “Something’s wrong” and say what you wanted; the AI then applies it to the current version.'); }
  static sinceOpened(): MiniAppChangedError { return new MiniAppChangedError('This app changed since you opened this page. Look again before going back to an earlier version.'); }
}
/** A change to this app is still being made or waits for the person. */
export class MiniAppHasOpenChangeError extends AutoMateError { constructor(readonly executionId: number) { super(ERROR_CODES.MINI_APP_HAS_OPEN_CHANGE, 'A change to this app is not finished yet. Finish or cancel it first.'); } }
/** Another tab saved or cleared the data first. */
export class MiniAppDataConflictError extends AutoMateError { constructor() { super(ERROR_CODES.MINI_APP_DATA_CONFLICT, 'This app’s data changed somewhere else. Reload the page to see it.'); } }
/** The value to keep is over the limit. */
export class MiniAppDataTooLargeError extends AutoMateError { constructor() { super(ERROR_CODES.MINI_APP_DATA_TOO_LARGE, `An app can keep at most ${MAX_APP_DATA_BYTES / 1024} KB of data.`); } }
/** Recorded on a run whose every file was refused. */
export class MiniAppNotReadyError extends AutoMateError { constructor(attempts: number) { super(ERROR_CODES.MINI_APP_NOT_READY, `The AI could not make an app that works inside Auto-Mate. It tried ${attempts === 1 ? 'once' : `${attempts} times`}. Try again, or ask for something simpler.`); } }
