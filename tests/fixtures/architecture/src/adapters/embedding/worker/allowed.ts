import { pipeline } from '@huggingface/transformers';
import * as ort from 'onnxruntime-web/wasm';
import { value } from '../../../core/allowed';
import { other } from '../allowed';
export const sibling = [pipeline, ort, value, other];
