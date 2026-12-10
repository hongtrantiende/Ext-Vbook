#!/usr/bin/env node
/**
 * Full encryption pipeline (staged cleanly): Obfuscate -> Encrypt -> Build ZIP
 * Usage: node tools/encrypt/pipeline.js <extPath> [--v1 | --v2 | --crypto-version <1|2>] [--no-obfuscate] [--publish]
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { obfuscateExtension } = require('./obfuscate');
const { encryptExtension } = require('./encrypt');
const { buildExtensionZip } = require('../cli/build/build');

function createStagedExtensionCopy(absExtPath) {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbook-encrypt-'));
  const pluginJsonPath = path.join(absExtPath, 'plugin.json');
  const iconPath = path.join(absExtPath, 'icon.png');
  const srcDir = path.join(absExtPath, 'src');

  if (!fs.existsSync(pluginJsonPath)) {
    throw new Error(`plugin.json not found: ${pluginJsonPath}`);
  }
  if (!fs.existsSync(srcDir)) {
    throw new Error(`src/ directory not found: ${srcDir}`);
  }

  fs.copyFileSync(pluginJsonPath, path.join(stageDir, 'plugin.json'));
  if (fs.existsSync(iconPath)) {
    fs.copyFileSync(iconPath, path.join(stageDir, 'icon.png'));
  }

  const stageSrcDir = path.join(stageDir, 'src');
  fs.mkdirSync(stageSrcDir, { recursive: true });
  for (const file of fs.readdirSync(srcDir)) {
    if (file.endsWith('.js') && !file.endsWith('.bundle.js') && !file.endsWith('.encrypted.js')) {
      fs.copyFileSync(path.join(srcDir, file), path.join(stageSrcDir, file));
    }
  }

  return stageDir;
}

async function fullEncryptionPipeline(extPath, options = {}) {
  const workspaceRoot = path.resolve(__dirname, '..', '..');
  const absPath = path.resolve(extPath);
  const stageDir = createStagedExtensionCopy(absPath);

  try {
    console.log('\nFull encryption pipeline');
    console.log('========================');

    if (!options.noObfuscate) {
      console.log('\nStep 1: Obfuscate source scripts');
      const obfOk = obfuscateExtension(stageDir, { inPlace: true });
      if (!obfOk) {
        console.error('Obfuscation failed. Fix syntax errors in src/*.js and try again.');
        return false;
      }
    }

    console.log('\nStep 2: Encrypt staged scripts');
    const encOk = encryptExtension(stageDir, { version: options.version, inPlace: true });
    if (!encOk) {
      console.error('Encryption failed. Verify plugin.json metadata and try again.');
      return false;
    }

    console.log('\nStep 3: Package plugin.zip');
    const buildResult = await buildExtensionZip(workspaceRoot, stageDir, false);
    if (!buildResult || !buildResult.success) {
      console.error('Packaging plugin.zip failed.');
      return false;
    }

    const targetZipPath = path.join(absPath, 'plugin.zip');
    fs.copyFileSync(path.join(stageDir, 'plugin.zip'), targetZipPath);
    const finalSize = fs.statSync(targetZipPath).size;

    console.log(`\nPipeline complete: ${targetZipPath} (${finalSize} bytes, metadata.encrypt = true).`);

    if (options.publish) {
      const srcRoot = path.join(workspaceRoot, 'extensions-src');
      const relFromSrc = path.relative(srcRoot, absPath);
      if (!relFromSrc || relFromSrc.startsWith('..') || path.isAbsolute(relFromSrc)) {
        throw new Error(`--publish requires an extension inside extensions-src/<type>/<slug> (got: ${absPath})`);
      }
      const pubDir = path.join(workspaceRoot, 'extensions', relFromSrc);
      fs.mkdirSync(pubDir, { recursive: true });
      fs.copyFileSync(targetZipPath, path.join(pubDir, 'plugin.zip'));
      const srcIconPath = path.join(absPath, 'icon.png');
      if (fs.existsSync(srcIconPath)) {
        fs.copyFileSync(srcIconPath, path.join(pubDir, 'icon.png'));
      }
      console.log(`Published to: ${path.relative(workspaceRoot, pubDir)} (plugin.zip + icon.png only).`);
    }

    return true;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  let extPath = null;
  let version = null;
  let noObfuscate = false;
  let publish = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--v2') version = 2;
    else if (args[i] === '--v1') version = 1;
    else if (args[i] === '--no-obfuscate') noObfuscate = true;
    else if (args[i] === '--publish') publish = true;
    else if (args[i] === '--crypto-version' && args[i + 1]) version = Number(args[++i]);
    else if (!args[i].startsWith('-') && !extPath) extPath = args[i];
  }

  if (!extPath) {
    console.error('Usage: node tools/encrypt/pipeline.js <extPath> [--v1 | --v2 | --crypto-version <1|2>] [--no-obfuscate] [--publish]');
    console.error('Example: node tools/encrypt/pipeline.js extensions-src/novel/kychi_truyencv --v1 --publish');
    process.exit(1);
  }

  fullEncryptionPipeline(extPath, { version, noObfuscate, publish })
    .then((success) => process.exit(success ? 0 : 1))
    .catch((err) => {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    });
}

module.exports = {
  fullEncryptionPipeline
};
