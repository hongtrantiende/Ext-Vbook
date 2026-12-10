#!/usr/bin/env node
/**
 * Read-only audit: cross-reference root plugin.json with published
 * extensions/<type>/<slug>/plugin.zip and report encryption status grouped by type.
 * Never modifies any files.
 *
 * Usage: node tools/encrypt/check-published.js [--json] [--strict]
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const AdmZip = require('adm-zip');
const { EXTENSION_TYPES, EXTENSIONS_PUBLIC_DIR, EXTENSIONS_SRC_DIR } = require('../cli/shared/constants');
const {
  loadEnv,
  getV2ConfigFromEnv,
  getTokenMapFromEnv,
  decodeTokensToBuffer,
  isV2Payload,
} = require('./vbook-crypto');

function isGitIgnored(workspaceRoot, relPath) {
  try {
    execFileSync('git', ['check-ignore', '-q', relPath], { cwd: workspaceRoot, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function looksPlainJs(text) {
  const head = String(text || '').trim().slice(0, 200);
  if (!head) return false;
  return /^(load\(|var |let |const |function\b|\/\/|\/\*|try\s*\{|if\s*\(|Response\.)/.test(head)
    || head.includes('function execute(')
    || head.includes('Response.success(');
}

function inspectZipEncryption(zipPath, tokenMap, v2Header) {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  const pluginEntry = entries.find((e) => e.entryName === 'plugin.json' || e.entryName.endsWith('/plugin.json'));

  let encryptFlag = false;
  if (pluginEntry) {
    try {
      const pj = JSON.parse(pluginEntry.getData().toString('utf8'));
      encryptFlag = Boolean(pj && pj.metadata && pj.metadata.encrypt === true);
    } catch {
      encryptFlag = false;
    }
  }

  const jsEntries = entries.filter((e) => e.entryName.endsWith('.js'));
  const plainFiles = [];
  let v2Count = 0;
  let encCount = 0;

  for (const entry of jsEntries) {
    const text = entry.getData().toString('utf8');
    if (looksPlainJs(text)) {
      plainFiles.push(entry.entryName);
      continue;
    }
    encCount++;
    if (tokenMap && v2Header) {
      try {
        const bin = decodeTokensToBuffer(text, tokenMap);
        if (isV2Payload(bin, v2Header)) v2Count++;
      } catch {
        // Ignore decode preview errors
      }
    }
  }

  let status = 'UNENCRYPTED';
  let format = 'plain';
  if (jsEntries.length === 0) {
    status = 'NO_JS';
    format = 'unknown';
  } else if (encryptFlag && plainFiles.length === 0) {
    status = 'ENCRYPTED';
    format = v2Count === encCount && v2Count > 0 ? 'v2' : (v2Count > 0 ? 'mixed' : 'v1');
  } else if (encCount > 0 && plainFiles.length > 0) {
    status = 'PARTIAL';
    format = 'mixed';
  } else if (!encryptFlag && encCount > 0 && plainFiles.length === 0) {
    status = 'FLAG_MISSING';
    format = v2Count > 0 ? 'v2' : 'v1';
  }

  return {
    status,
    format,
    encryptFlag,
    jsTotal: jsEntries.length,
    encryptedCount: encCount,
    plainFiles,
  };
}

function checkPublishedZips(workspaceRoot) {
  loadEnv();
  let tokenMap = null;
  let v2Header = null;
  try { tokenMap = getTokenMapFromEnv(); } catch { tokenMap = null; }
  try {
    const v2Cfg = getV2ConfigFromEnv();
    v2Header = v2Cfg ? v2Cfg.header : null;
  } catch { v2Header = null; }

  const rootPluginPath = path.join(workspaceRoot, 'plugin.json');
  const rootPlugin = fs.existsSync(rootPluginPath)
    ? JSON.parse(fs.readFileSync(rootPluginPath, 'utf8'))
    : { data: [] };

  const catalogKeys = new Set();
  const catalogResults = [];

  for (const item of rootPlugin.data || []) {
    const match = String(item.path || '').match(/extensions\/([^/]+)\/([^/]+)\//);
    const dirType = match ? match[1] : (item.type || 'unknown');
    const slug = match ? match[2] : 'unknown';
    const relKey = `${dirType}/${slug}`;
    catalogKeys.add(relKey);

    const zipPath = path.join(workspaceRoot, EXTENSIONS_PUBLIC_DIR, dirType, slug, 'plugin.zip');
    const hasSrc = fs.existsSync(path.join(workspaceRoot, EXTENSIONS_SRC_DIR, dirType, slug, 'src'));

    if (!fs.existsSync(zipPath)) {
      catalogResults.push({
        ext: relKey,
        dirType,
        metaType: item.type || dirType,
        slug,
        name: item.name || slug,
        version: item.version || 1,
        source: item.source || '',
        hasSrc,
        status: 'MISSING_ZIP',
        format: 'none',
        encryptFlag: false,
        jsTotal: 0,
        encryptedCount: 0,
        plainFiles: [],
      });
      continue;
    }

    const info = inspectZipEncryption(zipPath, tokenMap, v2Header);
    catalogResults.push({
      ext: relKey,
      dirType,
      metaType: item.type || dirType,
      slug,
      name: item.name || slug,
      version: item.version || 1,
      source: item.source || '',
      hasSrc,
      ...info,
    });
  }

  // Detect folders in extensions/ not present in root plugin.json
  const uncataloged = [];
  const pubRoot = path.join(workspaceRoot, EXTENSIONS_PUBLIC_DIR);
  if (fs.existsSync(pubRoot)) {
    const typeDirs = fs.readdirSync(pubRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const type of typeDirs) {
      if (isGitIgnored(workspaceRoot, `${EXTENSIONS_PUBLIC_DIR}/${type}/`)) continue;
      const typeDir = path.join(pubRoot, type);
      const slugs = fs.readdirSync(typeDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort();

      for (const slug of slugs) {
        const relKey = `${type}/${slug}`;
        if (isGitIgnored(workspaceRoot, `${EXTENSIONS_PUBLIC_DIR}/${relKey}/`)) continue;
        if (catalogKeys.has(relKey)) continue;
        const zipPath = path.join(typeDir, slug, 'plugin.zip');
        const info = fs.existsSync(zipPath)
          ? inspectZipEncryption(zipPath, tokenMap, v2Header)
          : { status: 'MISSING_ZIP', format: 'none', encryptFlag: false, jsTotal: 0, encryptedCount: 0, plainFiles: [] };
        uncataloged.push({ ext: relKey, dirType: type, slug, ...info });
      }
    }
  }

  return { catalogResults, uncataloged };
}

function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const strict = args.includes('--strict');
  const workspaceRoot = path.resolve(__dirname, '..', '..');

  const { catalogResults, uncataloged } = checkPublishedZips(workspaceRoot);
  const encrypted = catalogResults.filter((r) => r.status === 'ENCRYPTED');
  const unencrypted = catalogResults.filter((r) => r.status !== 'ENCRYPTED');

  if (asJson) {
    console.log(JSON.stringify({
      catalogTotal: catalogResults.length,
      encryptedCount: encrypted.length,
      unencryptedCount: unencrypted.length,
      uncatalogedCount: uncataloged.length,
      catalogResults,
      uncataloged,
    }, null, 2));
    process.exit(strict && unencrypted.length > 0 ? 1 : 0);
  }

  console.log('\nVBook Published ZIP Audit (Root plugin.json Cross-Reference)');
  console.log('============================================================');
  console.log(`Catalog entries (plugin.json) : ${catalogResults.length}`);
  console.log(`Encrypted (OK)                : ${encrypted.length}`);
  console.log(`Not encrypted / issues        : ${unencrypted.length}`);
  console.log(`Extra folders outside catalog : ${uncataloged.length}\n`);

  const grouped = new Map();
  for (const item of catalogResults) {
    if (!grouped.has(item.dirType)) grouped.set(item.dirType, []);
    grouped.get(item.dirType).push(item);
  }

  const orderedTypes = [
    ...EXTENSION_TYPES.filter((t) => grouped.has(t)),
    ...[...grouped.keys()].filter((t) => !EXTENSION_TYPES.includes(t)).sort(),
  ];

  for (const type of orderedTypes) {
    const list = grouped.get(type);
    const encInGroup = list.filter((r) => r.status === 'ENCRYPTED').length;
    console.log(`[${type}] (${list.length} ext — ${encInGroup} da ma hoa, ${list.length - encInGroup} chua ma hoa)`);
    for (const item of list) {
      const tag = item.status === 'ENCRYPTED' ? '[OK]' : '[! ]';
      const detail = item.status === 'ENCRYPTED'
        ? `${item.format} (${item.encryptedCount}/${item.jsTotal} JS)`
        : `${item.status} (${item.plainFiles.length}/${item.jsTotal} plain JS)`;
      console.log(`  ${tag} ${item.slug.padEnd(28)} v${String(item.version).padEnd(3)} ${detail}`);
    }
    console.log('');
  }

  if (uncataloged.length > 0) {
    console.log(`[NGOAI ROOT plugin.json] (${uncataloged.length} thu muc trong extensions/)`);
    for (const item of uncataloged) {
      console.log(`  [?] ${item.ext.padEnd(36)} ${item.status} (${item.format})`);
    }
    console.log('');
  }

  process.exit(strict && unencrypted.length > 0 ? 1 : 0);
}

if (require.main === module) {
  main();
}

module.exports = { checkPublishedZips, inspectZipEncryption };
