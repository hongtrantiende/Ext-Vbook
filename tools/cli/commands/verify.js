'use strict';

const fs = require('fs');
const path = require('path');
const { EXTENSION_TYPES, EXTENSIONS_PUBLIC_DIR, EXTENSIONS_SRC_DIR } = require('../shared/constants');
const { printHeading, printStatus, printJson } = require('../shared/output');
const { checkExtensionZipIntegrity } = require('../build/build');

const ALLOWED_PUBLIC_FILES = new Set(['plugin.zip', 'icon.png']);

function handleVerifyCommand(options, workspaceRoot) {
  const extRoot = path.join(workspaceRoot, EXTENSIONS_PUBLIC_DIR);
  const extSrcRoot = path.join(workspaceRoot, EXTENSIONS_SRC_DIR);
  const rootPluginPath = path.join(workspaceRoot, 'plugin.json');

  const hasRootPlugin = fs.existsSync(rootPluginPath);
  const rootPlugin = hasRootPlugin ? JSON.parse(fs.readFileSync(rootPluginPath, 'utf8')) : {};
  const rootData = Array.isArray(rootPlugin.data) ? rootPlugin.data : [];

  const entries = [];
  let overallSuccess = hasRootPlugin;
  let totalExts = 0;
  let syncedExts = 0;

  if (!options.json) {
    printHeading('VBook project verification');
    if (!hasRootPlugin) {
      printStatus('warn', 'Root plugin.json is missing. Run `npm run build:catalog` to generate it.');
    }
    console.log('\nChecking public extensions alignment (plugin.zip + icon.png only)...');
  }

  for (const type of EXTENSION_TYPES) {
    const typeDir = path.join(extRoot, type);
    if (!fs.existsSync(typeDir)) continue;

    const folders = fs.readdirSync(typeDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    for (const folder of folders) {
      totalExts++;
      const relPath = `${EXTENSIONS_PUBLIC_DIR}/${type}/${folder}`;
      const pubDir = path.join(typeDir, folder);
      const pubZipPath = path.join(pubDir, 'plugin.zip');
      const pubIconPath = path.join(pubDir, 'icon.png');
      const srcRelPath = `${EXTENSIONS_SRC_DIR}/${type}/${folder}`;
      const srcPluginPath = path.join(extSrcRoot, type, folder, 'plugin.json');
      const hasSrcManifest = fs.existsSync(srcPluginPath);

      const issues = [];
      const extraEntries = fs.readdirSync(pubDir).filter((name) => !ALLOWED_PUBLIC_FILES.has(name));
      if (extraEntries.length > 0) {
        issues.push(`FORBIDDEN_PUBLIC_FILES(${extraEntries.join('|')})`);
      }
      if (!fs.existsSync(pubZipPath)) issues.push('MISSING_ZIP');
      if (!fs.existsSync(pubIconPath)) issues.push('MISSING_ICON');

      if (hasSrcManifest) {
        const inRoot = rootData.some((e) => e.path && e.path.includes(`${relPath}/`));
        if (!inRoot) issues.push('NOT_IN_ROOT');

        const integrity = checkExtensionZipIntegrity(workspaceRoot, srcRelPath, pubZipPath);
        if (integrity.exists && !integrity.upToDate) {
          issues.push('OUTDATED_ZIP');
        }
      }

      entries.push({ path: relPath, ok: issues.length === 0, issues });
      if (issues.length > 0) {
        overallSuccess = false;
        if (!options.json) printStatus('error', `${relPath} -> [${issues.join(', ')}]`);
      } else {
        syncedExts++;
        if (!options.json) printStatus('ok', relPath);
      }
    }
  }

  const summary = {
    success: overallSuccess,
    hasRootCatalog: hasRootPlugin,
    synced: syncedExts,
    total: totalExts,
    entries
  };

  if (options.json) {
    printJson(summary);
  } else {
    console.log(`\nSynchronized: ${syncedExts}/${totalExts} extensions.`);
    if (overallSuccess) {
      console.log('All public extensions are built, zipped, and cataloged.');
    } else {
      console.warn('Action needed: Rebuild outdated ZIP files or run `npm run build:catalog`.');
    }
  }

  return overallSuccess;
}

module.exports = {
  handleVerifyCommand
};
