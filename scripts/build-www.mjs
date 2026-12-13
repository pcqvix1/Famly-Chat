import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'www');

const FILES_TO_COPY = [
    'index.html',
    'chat.html',
    'style.css',
    'firebase-config.js',
    'app.js',
    'capacitor-setup.js',
    'live-update.js',
    'worker.js',
    'firebase-messaging-sw.js',
    'manifest.json',
    'icon.png'
];

const DIRS_TO_COPY = ['icons'];

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const file of FILES_TO_COPY) {
    const src = path.join(rootDir, file);
    if (!fs.existsSync(src)) {
        console.error(`Arquivo obrigatório não encontrado: ${file}`);
        process.exit(1);
    }
    fs.copyFileSync(src, path.join(outDir, file));
}

for (const dir of DIRS_TO_COPY) {
    const srcDir = path.join(rootDir, dir);
    if (fs.existsSync(srcDir)) {
        fs.cpSync(srcDir, path.join(outDir, dir), { recursive: true });
    }
}

console.log('Build concluído em ./www com sucesso!');
