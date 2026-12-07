// The "Index" group of the settings tab (section-index design D10): its place only. The index has no
// stored setting; "Index on this device" is kept on the device (index-sync design D7, ADR 0007).

import type { TabGroupInfo } from '../settings/tab-groups';

export const vaultIndexTabGroup: TabGroupInfo = { id: 'vault-index', heading: 'Index', order: 300 };
