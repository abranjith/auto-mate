// The only place the AI's instructions for making an app are written (FEAT-125).
// The list of what is refused comes from the check itself, so the two cannot
// drift apart.

import { APP_RULES, describeAppProblem } from './app-check';
import { APP_REPLY_TIMEOUT_MS, MAX_APP_DATA_BYTES } from './limits';

export interface AppContractContext {
  /** How many files the AI may submit in this run. */
  readonly attemptLimit: number;
  /** True when this run changes an app, whose current file is in the same prompt. */
  readonly existing: boolean;
}

const CHANGE_RULES = [
  'CURRENT APP FILE above is the app as it is now. Change only what the person asked for, and send the whole file again, not a part of it.',
  'Keep its name unless the person asks for another one.',
];

/**
 * Write the instructions for making or changing an app.
 * @param context The attempt limit, and whether an app is being changed.
 * @returns Text for the `application_text` part of the prompt.
 * @example renderAppContract({ attemptLimit: 3, existing: false })
 */
export function renderAppContract({ attemptLimit, existing }: AppContractContext): string {
  return [
    'APP RULES',
    'If the person asks for a small tool, such as a calculator, checklist, tracker, form, quiz, or simple game, make it with submit_app. If they ask a question, answer in words and do not call submit_app.',
    ...(existing ? CHANGE_RULES : []),
    'An app is one HTML file with all of its CSS and JavaScript inside. It opens in a frame inside Auto-Mate, where the browser refuses everything else. A file is refused when it breaks one of these rules:',
    ...APP_RULES.map((rule) => `- ${describeAppProblem(rule)}`),
    'Keeping data:',
    '- await automate.load() gives the value saved last, or null when nothing was saved or saving is off. Call it once when the page opens.',
    `- await automate.save(value) keeps one JSON value for the whole app, and replaces the last one. The limit is ${MAX_APP_DATA_BYTES / 1024} KB. Call it after every change the person makes.`,
    `- save never throws. It gives { ok: true }, or { ok: false, reason } where reason is too_large, unavailable, conflict, too_many, or failed. Both answer within ${APP_REPLY_TIMEOUT_MS / 1000} seconds.`,
    '- Saved data may come from an earlier version of the app. Check its shape, use what you can, and never fail because something is missing.',
    '- The app must stay usable when saving is unavailable. Show a short message on the page when a save fails.',
    'How it must work:',
    '- Everything can be used with the keyboard, and every field and button has a label.',
    '- It works at a width of 320 pixels, without scrolling sideways, and on a wide screen.',
    '- It follows the computer\'s light or dark setting with prefers-color-scheme, and its text is easy to read in both.',
    '- No loop runs without end. Use requestAnimationFrame or a timer for anything that keeps moving.',
    '- Write everything the person sees in plain, everyday English. Use the language of their request if it is another one.',
    `You may submit at most ${attemptLimit} ${attemptLimit === 1 ? 'file' : 'files'}. Check your file against every rule before you send it. When one passes, stop and tell the person in one or two sentences what you made; they try it before keeping it.`,
  ].join('\n');
}
