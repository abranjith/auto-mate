import { AutoMateError } from './automate-error';
import { ERROR_CODES } from './error-codes';
import { describeLibraryRefusal, type LibraryRefusal } from '../libraries/library-check';
import { describeReportedLibrary } from '../libraries/library-reports';

/** A check stopped a library from being added. The message is the application's own words. */
export class LibraryRefusedError extends AutoMateError { constructor(readonly refusal: LibraryRefusal, readonly library: string) { super(ERROR_CODES.LIBRARY_REFUSED, describeLibraryRefusal(refusal, library)); } }
/** A service the checks need did not give a usable answer, so nothing was added. */
export class LibraryCheckUnavailableError extends AutoMateError { constructor(readonly service: 'PyPI' | 'OSV', cause?: unknown) { super(ERROR_CODES.LIBRARY_CHECK_UNAVAILABLE, `Auto-Mate could not reach ${service === 'OSV' ? 'OSV, the list of known library problems' : 'PyPI, where libraries come from'}, so no library was added. Check the internet connection and try again.`, cause); } }
/** A library that saved code already uses was reported as malicious later. */
export class LibraryReportedError extends AutoMateError { constructor(readonly library: string) { super(ERROR_CODES.LIBRARY_REPORTED, `${describeReportedLibrary(library)} Repair the task with AI to use another library.`); } }
