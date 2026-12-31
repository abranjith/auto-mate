import { createFileRoute } from '@tanstack/react-router';
import { ResultsPage } from '../components/results/results-page';
import { parseResultsSearch } from '../components/results/results-search';

/** Show the outputs that the address asks for. */
function Results() { return <ResultsPage search={Route.useSearch()} />; }

export const Route = createFileRoute('/results')({ validateSearch: parseResultsSearch, component: Results });
