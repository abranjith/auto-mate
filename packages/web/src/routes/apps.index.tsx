import { createFileRoute } from '@tanstack/react-router';
import { AppList } from '../components/apps/app-list';

export const Route = createFileRoute('/apps/')({ component: AppList });
