// מעתיק את קבצי ffmpeg.wasm לתיקיית public כדי שייטענו מאותו מקור (ללא CDN)
import { mkdirSync, copyFileSync } from 'node:fs';
const src = 'node_modules/@ffmpeg/core/dist/esm';
const dst = 'public/ffmpeg';
mkdirSync(dst, { recursive: true });
for (const f of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) copyFileSync(`${src}/${f}`, `${dst}/${f}`);
console.log('ffmpeg core copied to public/ffmpeg');
