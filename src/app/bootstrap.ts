import { useFeatureRegistry } from '@/core/registry';
import { antigravityFeature } from '@/features/antigravity';
import { browserFeature } from '@/features/browser';
import { classroomFeature } from '@/features/classroom';
import { databaseFeature } from '@/features/database';
import { editorFeature } from '@/features/editor';
import { explorerFeature } from '@/features/explorer';
import { httpFeature } from '@/features/http';
import { identityFeature } from '@/features/identity';
import { mysqlServerFeature } from '@/features/mysql_server';
import { projectTemplatesFeature } from '@/features/project_templates';
import { runtimeFeature } from '@/features/runtime';
import { searchFeature } from '@/features/search';
import { settingsFeature } from '@/features/settings';
import { terminalFeature } from '@/features/terminal';
import { viewersFeature } from '@/features/viewers';
import { welcomeFeature } from '@/features/welcome';

let bootstrapped = false;

/**
 * Single Composition Root for all RPL Studio features.
 *
 * To add a new feature:
 * 1. Create `src/features/<feature-name>/` with a public `index.tsx` exporting `FeatureModule`.
 * 2. Import and register it in the array below.
 * Never modify other features when adding a new one.
 */
export function bootstrapFeatures(): void {
  if (bootstrapped) return;
  bootstrapped = true;

  const { registerFeature } = useFeatureRegistry.getState();

  const enabledFeatures = [
    explorerFeature,
    searchFeature,
    editorFeature,
    viewersFeature,
    browserFeature,
    httpFeature,
    databaseFeature,
    mysqlServerFeature,
    classroomFeature,
    terminalFeature,
    runtimeFeature,
    welcomeFeature,
    projectTemplatesFeature,
    identityFeature,
    settingsFeature,
    antigravityFeature,
  ];

  for (const feature of enabledFeatures) {
    registerFeature(feature);
  }
}
