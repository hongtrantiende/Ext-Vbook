#!/usr/bin/env node
/**
 * VBook Extension Decoder
 * Usage: node tools/encrypt/decoder.js <input.zip> [-o output.zip] [-v]
 *
 * Deps: npm install adm-zip dotenv
 */

'use strict';

const crypto = require('crypto');
const zlib = require('zlib');
const path = require('path');
const AdmZip = require('adm-zip');
const {
  loadEnv,
  getV1ConfigFromEnv,
  getV2ConfigFromEnv,
  hasFullV2Config,
  getTokenMapFromEnv,
  decodeTokensToBuffer,
  isV2Payload,
  decryptV2Payload,
} = require('./vbook-crypto');

function pkcs7Unpad(buf) {
  const pad = buf[buf.length - 1];
  if (pad < 1 || pad > 16) throw new Error('bad pad byte');
  for (let i = buf.length - pad; i < buf.length; i++) {
    if (buf[i] !== pad) throw new Error('inconsistent padding');
  }
  return buf.slice(0, buf.length - pad);
}

function lstrip0(s) { return s.replace(/^0+/, '') || '0'; }
function md5hex(buf) { return crypto.createHash('md5').update(buf).digest('hex'); }
function md5buf(buf) { return crypto.createHash('md5').update(buf).digest(); }
function sha256(s) { return crypto.createHash('sha256').update(s, 'utf8').digest(); }

function generateKeyMatrix(meta, zipName) {
  loadEnv();
  const { salt } = getV1ConfigFromEnv();

  const rawSrc = (meta.source || '').trim();
  const rawName = (meta.name || '').trim();
  const rawAuth = (meta.author || '').trim();
  const cleanZip = zipName.replace(/\.zip$/i, '').trim();

  const sources = [...new Set([
    rawSrc,
    rawSrc + '/',
    rawSrc.replace(/\/$/, ''),
    rawSrc.replace('https://', 'http://'),
    rawName,
    cleanZip,
    '',
  ].filter(s => s !== null && s !== undefined))];

  const authors = [...new Set([
    rawAuth,
    rawAuth.toLowerCase(),
    rawAuth.toUpperCase(),
    cleanZip,
    '',
  ].filter(a => a !== null && a !== undefined))];

  const seen = new Set();
  const matrix = [];

  for (const src of sources) {
    for (const auth of authors) {
      const payloadBuf = Buffer.from(`${salt}${src}${auth}`, 'utf8');
      const hexRaw = md5hex(payloadBuf);
      const md5Bytes = md5buf(payloadBuf);

      const variants = [
        hexRaw,
        lstrip0(hexRaw),
        hexRaw.toUpperCase(),
        lstrip0(hexRaw).toUpperCase(),
      ];

      for (const hexVar of variants) {
        const aesKeySha = sha256(hexVar);
        const keyA = aesKeySha.toString('hex') + md5Bytes.toString('hex');
        if (!seen.has(keyA)) {
          seen.add(keyA);
          matrix.push({ aesKey: aesKeySha, md5iv: md5Bytes, label: 'v1' });
        }

        const hexBuf = Buffer.from(hexVar, 'utf8');
        if (hexBuf.length === 32) {
          const keyB = hexBuf.toString('hex') + md5Bytes.toString('hex');
          if (!seen.has(keyB)) {
            seen.add(keyB);
            matrix.push({ aesKey: hexBuf, md5iv: md5Bytes, label: 'v1-hex' });
          }
        }
      }
    }
  }

  return matrix;
}

const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function isValidJS(text) {
  if (!text || text.length < 30) return false;

  let printable = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 10 || code === 13 || code === 9 || (code >= 32 && code !== 127 && code !== 0xfffd)) {
      printable++;
    }
  }
  if (printable / text.length < 0.85) return false;

  const keywords = ['function', 'var ', 'let ', 'const ', 'load(', 'STV',
                    'Response', 'return', '=[]', '={}', '=>'];
  if (keywords.some(k => text.includes(k))) return true;

  const t = text.trim();
  return (t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'));
}

function smartDecompress(buf) {
  try {
    const text = utf8Decoder.decode(buf);
    if (isValidJS(text)) return text;
  } catch {}

  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      const text = utf8Decoder.decode(zlib.gunzipSync(buf));
      if (isValidJS(text)) return text;
    } catch {}
  }

  const zlibIdx = buf.indexOf(Buffer.from([0x78, 0x9c]));
  if (zlibIdx !== -1) {
    try {
      const text = utf8Decoder.decode(zlib.inflateSync(buf.slice(zlibIdx)));
      if (isValidJS(text)) return text;
    } catch {}
  }

  const maxOffset = Math.min(buf.length, 64);
  for (let offset = 0; offset < maxOffset; offset++) {
    try {
      const text = utf8Decoder.decode(zlib.inflateRawSync(buf.slice(offset)));
      if (isValidJS(text)) return text;
    } catch {}
  }

  return null;
}

function decodeAuthenticatedV2Buffer(buf) {
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    try { return utf8Decoder.decode(zlib.gunzipSync(buf)); } catch {}
  }
  if (buf[0] === 0x78 && (buf[1] === 0x9c || buf[1] === 0xda || buf[1] === 0x01)) {
    try { return utf8Decoder.decode(zlib.inflateSync(buf)); } catch {}
  }
  return utf8Decoder.decode(buf);
}

const NULL_IV = Buffer.alloc(16, 0);

function tryAesDecrypt(aesKey, iv, mode, data) {
  try {
    const algo = mode === 'ecb' ? 'aes-256-ecb' : 'aes-256-cbc';
    const decipher = mode === 'ecb'
      ? crypto.createDecipheriv(algo, aesKey, '')
      : crypto.createDecipheriv(algo, aesKey, iv);

    decipher.setAutoPadding(false);
    const raw = Buffer.concat([decipher.update(data), decipher.final()]);

    try {
      const result = smartDecompress(pkcs7Unpad(raw));
      if (result) return result;
    } catch {}

    const result = smartDecompress(raw);
    if (result) return result;
  } catch {}
  return null;
}

function tryDecryptV2(binData, meta, v2Config) {
  const rawSrc = (meta.source || '').trim();
  const rawAuth = (meta.author || '').trim();
  const srcVariants = [...new Set([rawSrc, rawSrc.replace(/\/$/, ''), rawSrc + '/'])];
  const authVariants = [...new Set([rawAuth, rawAuth.toLowerCase(), rawAuth.toUpperCase(), ''])];

  let lastError = 'Integrity check failed';
  for (const src of srcVariants) {
    for (const auth of authVariants) {
      const res = decryptV2Payload(binData, src, auth, v2Config);
      if (res.ok) {
        return { text: decodeAuthenticatedV2Buffer(res.buffer), method: 'v2' };
      }
      if (res.error && !res.error.includes('Integrity')) {
        return { text: null, method: `Failed: ${res.error}` };
      }
      if (res.error) lastError = res.error;
    }
  }
  return { text: null, method: `Failed: ${lastError}` };
}

function decryptPayload(rawStr, keyMatrix, meta = {}, options = {}) {
  const head = rawStr.slice(0, 100);
  if (head.includes('load(') || head.includes('var ') || head.includes('let ') || head.includes('function')) {
    return { text: rawStr, method: 'plain' };
  }

  const tokenMap = options.tokenMap || getTokenMapFromEnv();
  let binData;
  try {
    binData = decodeTokensToBuffer(rawStr, tokenMap);
  } catch {
    return { text: null, method: 'Base64 decode error' };
  }

  const v2Config = options.v2Config !== undefined ? options.v2Config : getV2ConfigFromEnv();
  if (v2Config && v2Config.header && isV2Payload(binData, v2Config.header)) {
    if (!hasFullV2Config(v2Config)) {
      return { text: null, method: 'Failed: Incomplete V2 configuration in .env' };
    }
    return tryDecryptV2(binData, meta, v2Config);
  }

  if (binData.length % 16 !== 0) {
    const pad = Buffer.alloc(16 - (binData.length % 16), 0);
    binData = Buffer.concat([binData, pad]);
  }

  for (const { aesKey, md5iv, label } of keyMatrix) {
    let r = tryAesDecrypt(aesKey, NULL_IV, 'cbc', binData);
    if (r) return { text: r, method: label };

    if (binData.length > 16) {
      r = tryAesDecrypt(aesKey, binData.slice(0, 16), 'cbc', binData.slice(16));
      if (r) return { text: r, method: label };
    }

    r = tryAesDecrypt(aesKey, null, 'ecb', binData);
    if (r) return { text: r, method: label };

    r = tryAesDecrypt(aesKey, md5iv, 'cbc', binData);
    if (r) return { text: r, method: label };
  }

  return { text: null, method: 'Failed: No matching key or mode' };
}

function processZip(inputPath, outputPath) {
  loadEnv();
  const tokenMap = getTokenMapFromEnv();
  const v2Config = getV2ConfigFromEnv();

  const zipName = path.basename(inputPath);
  const zipStem = zipName.replace(/\.zip$/i, '');
  const zip = new AdmZip(inputPath);
  const entries = zip.getEntries();

  const files = {};
  for (const e of entries) {
    if (!e.isDirectory) files[e.entryName] = e.getData();
  }

  if (Object.keys(files).length === 0) throw new Error('Empty zip file');

  const meta = { source: '', author: '', name: '' };
  let pluginName = zipStem;

  for (const [filename, buf] of Object.entries(files)) {
    if (filename.endsWith('plugin.json')) {
      try {
        const cfg = JSON.parse(buf.toString('utf8'));
        meta.source = cfg.metadata?.source || '';
        meta.author = cfg.metadata?.author || '';
        meta.name = cfg.metadata?.name || '';

        if (meta.name) pluginName = meta.name.replace(/[\\/*?:"<>|]/g, '').trim();

        if (cfg.metadata) {
          cfg.metadata.encrypt = false;
          delete cfg.metadata.encryptVersion;
        } else {
          cfg.encrypt = false;
        }

        files[filename] = Buffer.from(JSON.stringify(cfg, null, 2), 'utf8');
      } catch {}
      break;
    }
  }

  if (!outputPath) {
    const dir = path.dirname(inputPath);
    outputPath = path.join(dir, `${pluginName}_decoded.zip`);
  }

  let keyMatrix = null;
  let successCount = 0;
  let jsCount = 0;
  let foundMethod = null;
  let lastError = null;

  const outZip = new AdmZip();

  for (const [filename, buf] of Object.entries(files)) {
    const isJs = filename.endsWith('.js') && !filename.includes('decode');

    if (isJs) {
      jsCount++;
      const rawStr = buf.toString('utf8');
      const binPreview = decodeTokensToBuffer(rawStr, tokenMap);
      const needsV1Matrix = !(v2Config && v2Config.header && isV2Payload(binPreview, v2Config.header));
      if (needsV1Matrix && !keyMatrix) {
        keyMatrix = generateKeyMatrix(meta, zipStem);
      }

      const { text, method } = decryptPayload(rawStr, keyMatrix || [], meta, {
        tokenMap,
        v2Config,
      });
      const savePath = `src/${path.basename(filename)}`;

      if (text) {
        successCount++;
        if (!foundMethod && !method.startsWith('Failed')) foundMethod = method;
        outZip.addFile(savePath, Buffer.from(text, 'utf8'));
      } else {
        lastError = method;
        outZip.addFile(savePath, buf);
      }
    } else {
      if (filename.endsWith('plugin.json') || !filename.endsWith('.zip')) {
        outZip.addFile(filename, buf);
      }
    }
  }

  outZip.writeZip(outputPath);
  return { successCount, jsCount, outputPath, foundMethod, lastError };
}

function main() {
  const args = process.argv.slice(2);
  let inputPath = null;
  let outputPath = null;
  let verbose = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-o' || args[i] === '--output') { outputPath = args[++i]; }
    else if (args[i] === '-v' || args[i] === '--verbose') { verbose = true; }
    else if (!inputPath) { inputPath = args[i]; }
  }

  if (!inputPath) {
    console.error('Usage: node tools/encrypt/decoder.js <input.zip> [-o output.zip] [-v]');
    process.exit(1);
  }

  const ext = path.extname(inputPath).toLowerCase();
  if (ext !== '.zip') {
    console.error('Error: Only .zip extension packages are supported.');
    process.exit(1);
  }

  try {
    const { successCount, jsCount, outputPath: out, foundMethod, lastError } = processZip(inputPath, outputPath);
    console.log('VBook extension decoder');
    console.log('=======================');
    console.log('Input:     ' + inputPath);
    console.log('Output:    ' + out);
    console.log('JS files:  ' + jsCount);
    console.log('Decoded:   ' + successCount + '/' + jsCount);
    if (foundMethod) console.log('Format:    ' + foundMethod);
    if (successCount > 0) {
      console.log('\nDecoded extension saved to ' + out + '.');
    } else {
      if (verbose && lastError) console.warn('\nReason:    ' + lastError);
      console.warn('No encrypted scripts could be decoded from this archive.');
    }
  } catch (err) {
    console.error('Error: ' + err.message);
    if (verbose) console.error(err.stack);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { processZip, decryptPayload, generateKeyMatrix };
