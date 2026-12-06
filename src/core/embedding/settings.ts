// The "Embedding model" group of the settings tab (model-download design D8). There is no stored
// setting in this change, so no SettingsSection: core only says where the group sits. Its rows
// are built in src/ui/settings/embedding-group.ts.

import type { TabGroupInfo } from '../settings/tab-groups';

/** Before "Diagnostics" (900). */
export const embeddingTabGroup: TabGroupInfo = { id: 'embedding-model', heading: 'Embedding model', order: 100 };
