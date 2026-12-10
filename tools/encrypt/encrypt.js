#!/usr/bin/env node
/**
 * ENCRYPT.JS - Encrypt Obfuscated JavaScript Files
 * Usage: node encrypt.js <extPath> [--v1 | --v2 | --crypto-version <1|2>]
 *
 * Input:  plugin.json + src/*.bundle.js
 * Output: src/*.encrypted.js
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
  loadEnv,
  getV1ConfigFromEnv,
  getV2ConfigFromEnv,
  hasFullV2Config,
  getTokenMapFromEnv,
  encodeTokens,
  encryptV2Payload,
} = require('./vbook-crypto');

function generateEncryptionKey(metadata) {
  loadEnv();
  const { salt } = getV1ConfigFromEnv();
  const source = (metadata.source || '').trim();
  const author = (metadata.author || '').trim();
  const payload = `${salt}${source}${author}`;

  const hexKey = crypto.createHash('md5')
    .update(payload, 'utf8')
    .digest('hex');

  const aesKey = crypto.createHash('sha256')
    .update(hexKey, 'utf8')
    .digest();

  const iv = Buffer.alloc(16, 0);
  return { aesKey, iv };
}

function encryptCode(code, aesKey, iv, options = {}) {
  const version = options.version || 1;
  if (version === 2) {
    return encryptV2Payload(code, options.metadata || {}, options.v2Config || null, options.tokenMap || null);
  }
  if (version !== 1) {
    throw new Error(`Unknown source crypto version: ${version}`);
  }

  try {
    const cipher = crypto.createCipheriv('aes-256-cbc', aesKey, iv);
    cipher.setAutoPadding(true);

    const encrypted = Buffer.concat([
      cipher.update(code, 'utf8'),
      cipher.final(),
    ]);

    return encodeTokens(encrypted.toString('base64'), options.tokenMap || null);
  } catch (err) {
    throw new Error(`Encryption failed: ${err.message}`);
  }
}

function encryptExtension(extPath, options = {}) {
  loadEnv();
  const pluginJsonPath = path.join(extPath, 'plugin.json');
  if (!fs.existsSync(pluginJsonPath)) {
    throw new Error(`plugin.json not found: ${pluginJsonPath}`);
  }

  const plugin = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
  const metadata = plugin.metadata || {};

  const requestedVersion = options.version || metadata.encryptVersion || 1;
  const version = Number(requestedVersion);
  if (version !== 1 && version !== 2) {
    throw new Error(`Unknown source crypto version: ${requestedVersion}`);
  }

  const tokenMap = getTokenMapFromEnv();
  let aesKey = null;
  let iv = null;
  let v2Config = null;

  if (version === 2) {
    v2Config = getV2ConfigFromEnv();
    if (!hasFullV2Config(v2Config)) {
      throw new Error('Missing V2 settings in .env');
    }
  } else {
    ({ aesKey, iv } = generateEncryptionKey(metadata));
  }

  console.log(`\n${'='.repeat(70)}`);
  console.log(`ENCRYPT - v${version}`);
  console.log(`${'='.repeat(70)}`);
  console.log(`Source: ${metadata.source || ''}`);
  console.log(`Author: ${metadata.author || ''}\n`);

  const srcDir = path.join(extPath, 'src');
  if (!fs.existsSync(srcDir)) {
    throw new Error(`src/ directory not found: ${srcDir}`);
  }

  const inPlace = Boolean(options.inPlace);
  const inputFiles = inPlace
    ? fs.readdirSync(srcDir).filter(f => f.endsWith('.js') && !f.endsWith('.bundle.js') && !f.endsWith('.encrypted.js'))
    : fs.readdirSync(srcDir).filter(f => f.endsWith('.bundle.js'));

  if (inputFiles.length === 0) {
    throw new Error(inPlace ? 'No .js files found in src/.' : 'No .bundle.js files found. Run obfuscate.js first.');
  }

  let successCount = 0;
  const updates = {};

  for (const file of inputFiles) {
    const sourceFilePath = path.join(srcDir, file);
    const targetFilePath = inPlace
      ? sourceFilePath
      : path.join(srcDir, file.replace('.bundle.js', '.encrypted.js'));

    try {
      const code = fs.readFileSync(sourceFilePath, 'utf8');
      const encrypted = encryptCode(code, aesKey, iv, {
        version,
        metadata,
        v2Config,
        tokenMap,
      });

      fs.writeFileSync(targetFilePath, encrypted, 'utf8');
      console.log(`OK  ${file.padEnd(25)} -> ${encrypted.length.toString().padStart(7)} B (v${version})`);

      if (!inPlace) {
        const scriptName = file.replace('.bundle.js', '');
        updates[scriptName] = `${scriptName}.encrypted.js`;
      }
      successCount++;
    } catch (err) {
      console.log(`ERR ${file.padEnd(25)} ${err.message}`);
    }
  }

  if (successCount > 0 && (inPlace || Object.keys(updates).length > 0)) {
    plugin.metadata = plugin.metadata || {};
    plugin.metadata.encrypt = true;
    delete plugin.metadata.encryptVersion;

    if (!inPlace && plugin.script) {
      for (const [name, scriptPath] of Object.entries(updates)) {
        if (plugin.script[name]) {
          plugin.script[name] = scriptPath;
        }
      }
    }

    fs.writeFileSync(pluginJsonPath, JSON.stringify(plugin, null, 2), 'utf8');
    console.log('\nplugin.json updated');
  }

  console.log(`\n${'='.repeat(70)}`);
  console.log(`Result: ${successCount}/${inputFiles.length} files encrypted (v${version})`);
  console.log(`${'='.repeat(70)}\n`);

  return successCount === inputFiles.length;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let extPath = null;
  let version = null;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--v2') version = 2;
    else if (args[i] === '--v1') version = 1;
    else if (args[i] === '--crypto-version' && args[i + 1]) version = Number(args[++i]);
    else if (!args[i].startsWith('-') && !extPath) extPath = args[i];
  }

  if (!extPath) {
    console.error('Usage: node encrypt.js <extPath> [--v1 | --v2 | --crypto-version <1|2>]');
    process.exit(1);
  }

  try {
    const success = encryptExtension(path.resolve(extPath), { version });
    process.exit(success ? 0 : 1);
  } catch (err) {
    console.error(`\nERROR: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { generateEncryptionKey, encryptCode, encryptExtension };
