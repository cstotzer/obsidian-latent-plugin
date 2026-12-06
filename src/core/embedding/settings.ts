// The settings of the embedding model (embedding-model "Mirror endpoints are tried first";
// model-sources design D2): the two endpoint addresses, stored under the section `embedding`'s
// keys, both empty by default (a new key with a default needs no migration). Any string is kept
// as stored; the checks run where an endpoint is used (endpoints.ts) and when it is typed. The
// group's rows are built in src/ui/settings/embedding-group.ts.

import { readString, type SettingsSection } from '../settings/section';
import type { TabGroupInfo } from '../settings/tab-groups';
import type { EndpointSettings } from './endpoints';

/** The stored section: mutable, as the store's `update` changes it in place. */
export type EmbeddingSettings = { -readonly [K in keyof EndpointSettings]: EndpointSettings[K] };

export const embeddingSection: SettingsSection<EmbeddingSettings> = {
  keys: ['huggingFaceEndpoint', 'runtimeEndpoint'],
  read: (data) => {
    const fellBack: string[] = [];
    for (const key of ['huggingFaceEndpoint', 'runtimeEndpoint']) {
      if (key in data && typeof data[key] !== 'string') fellBack.push(key);
    }
    return {
      value: {
        huggingFaceEndpoint: readString(data.huggingFaceEndpoint, ''),
        runtimeEndpoint: readString(data.runtimeEndpoint, ''),
      },
      fellBack,
    };
  },
  write: (value) => ({ huggingFaceEndpoint: value.huggingFaceEndpoint, runtimeEndpoint: value.runtimeEndpoint }),
};

/** Before "Diagnostics" (900). */
export const embeddingTabGroup: TabGroupInfo = { id: 'embedding-model', heading: 'Embedding model', order: 100 };
