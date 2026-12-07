import { openDB } from 'idb';
import { value } from '../../core/allowed';
export const database = [openDB, value];
