import { readFile } from 'node:fs';
import { readFileSync } from 'fs';
import { createServer } from 'http';
import { BrowserWindow } from 'electron';
import { pipeline } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web';
import { own } from '../packages/obsidian-latent/src/allowed';
import { Plugin } from 'obsidian';
import { value } from './core/allowed';
import { handle } from './api/allowed';
import { view } from './ui/allowed';
import { thing } from './adapters/obsidian/allowed';
import { other } from './adapters/embedding/allowed';
export default class Main extends Plugin {
  async onload() {
    const desktop = await import('./adapters/desktop/allowed');
    void [value, handle, view, thing, other, desktop];
  }
}
