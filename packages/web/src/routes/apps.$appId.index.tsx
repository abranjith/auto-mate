import { createFileRoute } from '@tanstack/react-router';
import { AppPage } from '../components/apps/app-page';
import { OneApp } from '../components/apps/one-app';

/** One app: open it, change it, and look after it. */
function App() {
  const id = Number(Route.useParams().appId);
  return <OneApp id={id}>{(app) => <AppPage key={app.id} app={app} />}</OneApp>;
}
export const Route = createFileRoute('/apps/$appId/')({ component: App });
