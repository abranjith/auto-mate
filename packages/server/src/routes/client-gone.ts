import type { Request, Response } from 'express';

/** An AbortSignal that fires when the client disconnects before the response is done. */
export function clientGone(request: Request, response: Response): AbortSignal {
  const controller = new AbortController();
  response.on('close', () => { if (!response.writableFinished) controller.abort(new Error('The client disconnected.')); });
  request.on('aborted', () => controller.abort(new Error('The client disconnected.')));
  return controller.signal;
}
