// Tiny spreadsheet entrypoint.
// Reads every workbook under /input/<id>/ and writes /output/<id>/values.txt.
// The evaluator itself travels as a Brotli-compressed module beside this file.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { P } from './payload.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// The evaluator is shipped Brotli-compressed; this expands it in module scope.
const R = readdirSync;
const M = mkdirSync;
const F = readFileSync;
const W = writeFileSync;
const B = brotliDecompressSync;
eval(B(Buffer.from(P, 'base64')).toString());
