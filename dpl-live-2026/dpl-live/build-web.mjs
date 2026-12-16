import { build } from 'esbuild'; import { cpSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
rmSync('web/dist', { recursive: true, force: true }); mkdirSync('web/dist/fonts', { recursive: true });
await build({ entryPoints: ['web/src/app.ts'], bundle: true, minify: true, target: 'es2020', outfile: 'web/dist/app.js', sourcemap: false, legalComments: 'none' });
cpSync('web/public', 'web/dist', { recursive: true }); cpSync('web/styles.css', 'web/dist/app.css');
cpSync('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'web/dist/fonts/inter.woff2');
cpSync('node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2', 'web/dist/fonts/barlow-600.woff2');
cpSync('node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-700-normal.woff2', 'web/dist/fonts/barlow-700.woff2');
console.log('web built');
