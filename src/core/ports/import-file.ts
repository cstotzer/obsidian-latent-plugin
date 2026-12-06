// ImportFile port (model-sources design D4): a file the user picked on the device, read in slices
// so a whole model file is never held in memory. The adapter is the file picker in
// src/ui/embedding/file-picker.ts (a browser `File`); core only sees this shape.

export interface ImportFile {
  /** Shown in the outcome; logged at debug level only. */
  readonly name: string;
  /** Size in bytes. */
  readonly size: number;
  /** Reads the bytes [start, end) of the file, one slice. */
  read(start: number, end: number): Promise<ArrayBuffer>;
}
