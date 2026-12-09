import { Plugin } from 'obsidian';
import type { Contract } from '../../api/contract';
import { isLatentError } from '../../api/contract';
import { openHit } from '../search/open-hit';
import { sibling } from './own';
export const panel = [Plugin, isLatentError, openHit, sibling] as const;
export type Api = Contract;
