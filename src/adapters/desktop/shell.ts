/// <reference types="node" />
// Opening a folder in the system file manager (diagnostics-logging, "Open log
// folder"). Obsidian provides `electron` at runtime; it is external in the build
// and has no types in this repo, so only the one method used is typed.

export interface ShellLike {
  /** Resolves to an empty string on success, or an error message. */
  openPath(path: string): Promise<string>;
}

/** Electron's shell, or null when it is not available. */
export function loadShell(): ShellLike | null {
  try {
     
    const electron = require('electron') as { shell?: ShellLike };
    return electron.shell ?? null;
  } catch {
    return null;
  }
}

/** Opens `folder`; resolves to null on success, or the reason it could not be opened. */
export async function openFolder(folder: string, shell: ShellLike | null = loadShell()): Promise<string | null> {
  if (!shell) return 'the system file manager is not available';
  try {
    const error = await shell.openPath(folder);
    return error ? error : null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
