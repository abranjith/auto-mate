import { createFileRoute } from '@tanstack/react-router';
import { SETUP_STEPS, type SetupStepId } from '@automate/core';
import { SetupPage } from '../components/setup/setup-page';

/** The step an address names, or undefined for anything else. */
const knownStep = (value: unknown): SetupStepId | undefined => SETUP_STEPS.find((id) => id === value);

/** Open setup, at a step named in the address when there is one. The router keeps a value it could not validate, so it is checked here as well. */
function Setup() { return <SetupPage first={knownStep(Route.useSearch().step) ?? null} />; }

export const Route = createFileRoute('/setup')({
  component: Setup,
  validateSearch: (search: Record<string, unknown>): { step?: SetupStepId } => {
    const step = knownStep(search.step);
    return step ? { step } : {};
  },
});
