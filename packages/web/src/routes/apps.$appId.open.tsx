import { createFileRoute } from '@tanstack/react-router';
import { OneApp } from '../components/apps/one-app';
import { OpenApp } from '../components/apps/open-app';

/** The only page that starts an accepted app. Going there is the person's choice. */
function OpenedApp() {
  const id = Number(Route.useParams().appId);
  return <OneApp id={id}>{(app) => <OpenApp key={app.id} app={app} />}</OneApp>;
}
export const Route = createFileRoute('/apps/$appId/open')({ component: OpenedApp });
