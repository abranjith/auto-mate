import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UseSignInRequest, UseSignInResponse } from '@automate/core';
import { refreshConnection, switchSignIn, type SignInSide } from '../../api/connection-queries';
import { useOnce } from '../shared/use-once';

/** What the page needs to switch between the two sign-ins. */
export interface SwitchControls {
  readonly pending: boolean;
  readonly error: string | null;
  /** The last answer, with the side it was for. */
  readonly last: { readonly side: SignInSide; readonly response: UseSignInResponse } | null;
  switchTo(side: SignInSide, request?: UseSignInRequest): void;
  clear(): void;
}

/**
 * Switch which sign-in Auto-Mate uses, and check it.
 *
 * @returns The state of the switch. After a failed request the old sign-in is still in use.
 * @example const switching = useSwitchSignIn(); switching.switchTo('personal');
 */
export function useSwitchSignIn(): SwitchControls {
  const client = useQueryClient();
  const action = useOnce();
  const [last, setLast] = useState<SwitchControls['last']>(null);
  return {
    pending: action.pending, error: action.error, last,
    switchTo: (side, request = {}) => void action.run(async () => {
      const response = await switchSignIn(side, request);
      setLast({ side, response });
      if (response.outcome === 'used') await refreshConnection(client);
    }),
    clear: () => setLast(null),
  };
}
