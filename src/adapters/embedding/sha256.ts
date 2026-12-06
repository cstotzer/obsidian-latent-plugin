// Sha256Factory over @noble/hashes (embedding-model, design D4): an incremental SHA-256. Web
// Crypto's digest needs the whole file in one buffer, which on a phone doubles the peak.

import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { Sha256, Sha256Factory } from '../../core/ports/sha256';

export class NobleSha256Factory implements Sha256Factory {
  create(): Sha256 {
    const hash = sha256.create();
    return {
      update: (bytes) => {
        hash.update(bytes);
      },
      hex: () => bytesToHex(hash.digest()),
    };
  }
}
