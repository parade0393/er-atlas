#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(__dirname, 'src');
const OUT_FILE = path.join(__dirname, 'index.html');

// Core modules in topological dependency order
const CORE_FILES = [
  'core/utils.js',
  'core/layout.js',
  'core/router.js',
  'core/registry.js',
  'core/navigator.js',
  'core/flowchart-parser.js',
];

// Preferred order for built-in engines; any additional src/engines/*.js is auto-discovered
const PREFERRED_ENGINES = ['er.js', 'state.js', 'flowchart.js'];

const APP_FILES = [
  'core/export.js',
  'core/app.js',
];

function discoverEngineFiles() {
  const enginesDir = path.join(SRC_DIR, 'engines');
  const all = fs.readdirSync(enginesDir)
    .filter(f => f.endsWith('.js'))
    .sort();
  const ordered = [
    ...PREFERRED_ENGINES.filter(f => all.includes(f)),
    ...all.filter(f => !PREFERRED_ENGINES.includes(f)),
  ];
  return ordered.map(f => `engines/${f}`);
}

/**
 * Strips top-level ESM import/export syntax so modules can be cleanly wrapped
 * inside a single browser IIFE (zero runtime dependencies, works via file://).
 */
function stripModuleSyntax(code, relPath) {
  const cleaned = code
    .replace(/\r\n/g, '\n')
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*\n?/gm, '')
    .replace(/^import\s+['"][^'"]+['"];?\s*\n?/gm, '')
    .replace(/^export\s+default\s+/gm, '')
    .replace(/^export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/gm, '')
    .replace(/^export\s*\{[\s\S]*?\};?\s*\n?/gm, '')
    .trim();

  return `  /* --- ${relPath} --- */\n${cleaned.split('\n').map(l => (l ? '  ' + l : '')).join('\n')}`;
}

function build() {
  const template = fs.readFileSync(path.join(SRC_DIR, 'template.html'), 'utf8').replace(/\r\n/g, '\n');
  const styles = fs.readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8').replace(/\r\n/g, '\n').trimEnd();

  const engineFiles = discoverEngineFiles();
  const scriptOrder = [...CORE_FILES, ...engineFiles, ...APP_FILES];

  const chunks = scriptOrder.map(relPath => {
    const abs = path.join(SRC_DIR, relPath);
    const src = fs.readFileSync(abs, 'utf8');
    return stripModuleSyntax(src, relPath);
  });

  const bundledJs = `(() => {\n  'use strict';\n\n${chunks.join('\n\n')}\n})();`;

  // Verify bundled JS parses cleanly (catches syntax errors & duplicate declarations at build time)
  try {
    // eslint-disable-next-line no-new-func
    new Function(bundledJs);
  } catch (err) {
    console.error('[build] Bundled script syntax check failed:', err.message);
    process.exit(1);
  }

  const indentedStyles = styles.split('\n').map(l => (l ? '  ' + l : '')).join('\n');

  const html = template
    .replace('/*__STYLES__*/', () => indentedStyles)
    .replace('/*__SCRIPT__*/', () => bundledJs);

  fs.writeFileSync(OUT_FILE, html, 'utf8');

  const kb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
  const lines = html.split('\n').length;
  console.log(`[build] Built index.html (${lines} lines, ${kb} KB) from ${scriptOrder.length} modules:`);
  console.log(`        engines: ${engineFiles.map(f => path.basename(f, '.js')).join(', ')}`);
}

build();
