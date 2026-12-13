import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const rootDir = process.cwd();
const wwwDir = path.join(rootDir, 'www');
const otaDir = path.join(wwwDir, 'ota');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

if (!fs.existsSync(wwwDir)) {
    console.error('Pasta www não encontrada. Rode "npm run build" antes.');
    process.exit(1);
}

const now = new Date();
const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0')
].join('');

const baseVersion = pkg.version || '1.0.0';
const bundleId = process.argv[2] || `${baseVersion}-${stamp}`;
const zipFileName = `bundle-${bundleId}.zip`;
const hostingBaseUrl = 'https://famly-8f61d.web.app';

// Data/hora no formato DOS para compatibilidade total com ZipInputStream do Android
const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    crcTable[n] = c >>> 0;
}

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function collectEntries(dir, base = dir) {
    const entries = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(base, fullPath).replace(/\\/g, '/');
        if (relPath === 'ota' || relPath.startsWith('ota/')) continue;
        if (entry.isDirectory()) {
            entries.push({ isDir: true, fullPath, relPath: `${relPath}/` });
            entries.push(...collectEntries(fullPath, base));
        } else if (entry.isFile()) {
            entries.push({ isDir: false, fullPath, relPath });
        }
    }
    return entries;
}

function createZipBuffer(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const raw = entry.isDir ? Buffer.alloc(0) : fs.readFileSync(entry.fullPath);
        const method = entry.isDir ? 0 : 8;
        const compressed = entry.isDir ? Buffer.alloc(0) : zlib.deflateRawSync(raw);
        const crc = entry.isDir ? 0 : crc32(raw);
        const nameBuf = Buffer.from(entry.relPath, 'utf8');
        const extAttr = entry.isDir ? 0x10 : 0x20;

        const localHeader = Buffer.alloc(30 + nameBuf.length);
        localHeader.writeUInt32LE(0x04034b50, 0);
        localHeader.writeUInt16LE(20, 4);
        localHeader.writeUInt16LE(0x0800, 6);
        localHeader.writeUInt16LE(method, 8);
        localHeader.writeUInt16LE(dosTime, 10);
        localHeader.writeUInt16LE(dosDate, 12);
        localHeader.writeUInt32LE(crc, 14);
        localHeader.writeUInt32LE(compressed.length, 18);
        localHeader.writeUInt32LE(raw.length, 22);
        localHeader.writeUInt16LE(nameBuf.length, 26);
        localHeader.writeUInt16LE(0, 28);
        nameBuf.copy(localHeader, 30);

        localParts.push(localHeader, compressed);

        const centralHeader = Buffer.alloc(46 + nameBuf.length);
        centralHeader.writeUInt32LE(0x02014b50, 0);
        centralHeader.writeUInt16LE(20, 4);
        centralHeader.writeUInt16LE(20, 6);
        centralHeader.writeUInt16LE(0x0800, 8);
        centralHeader.writeUInt16LE(method, 10);
        centralHeader.writeUInt16LE(dosTime, 12);
        centralHeader.writeUInt16LE(dosDate, 14);
        centralHeader.writeUInt32LE(crc, 16);
        centralHeader.writeUInt32LE(compressed.length, 20);
        centralHeader.writeUInt32LE(raw.length, 24);
        centralHeader.writeUInt16LE(nameBuf.length, 28);
        centralHeader.writeUInt16LE(0, 30);
        centralHeader.writeUInt16LE(0, 32);
        centralHeader.writeUInt16LE(0, 34);
        centralHeader.writeUInt16LE(0, 36);
        centralHeader.writeUInt32LE(extAttr, 38);
        centralHeader.writeUInt32LE(offset, 42);
        nameBuf.copy(centralHeader, 46);

        centralParts.push(centralHeader);
        offset += localHeader.length + compressed.length;
    }

    const centralDir = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralDir, eocd]);
}

fs.rmSync(otaDir, { recursive: true, force: true });
fs.mkdirSync(otaDir, { recursive: true });

const entries = collectEntries(wwwDir);
const zipBuffer = createZipBuffer(entries);
fs.writeFileSync(path.join(otaDir, zipFileName), zipBuffer);

const checksum = crypto.createHash('sha256').update(zipBuffer).digest('hex');

const manifest = {
    bundleId,
    version: bundleId,
    url: `${hostingBaseUrl}/ota/${zipFileName}`,
    checksum,
    createdAt: now.toISOString()
};
fs.writeFileSync(path.join(otaDir, 'version.json'), JSON.stringify(manifest, null, 2));

console.log(`Bundle OTA gerado: www/ota/${zipFileName} (${zipBuffer.length} bytes)`);
console.log(`Manifesto OTA: www/ota/version.json (bundleId=${bundleId})`);
