import { Plugin } from 'obsidian';
import { EditorView } from '@codemirror/view';
import { handle } from '../api/allowed';
import { value } from '../core/allowed';
export const view = [Plugin, EditorView, handle, value];
