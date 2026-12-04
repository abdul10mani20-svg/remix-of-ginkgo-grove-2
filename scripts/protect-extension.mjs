/* Preserve executeScript functions: Chrome serializes them without outer closures. */
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'acorn';
import JavaScriptObfuscator from 'javascript-obfuscator';

export function protect(source, filename = 'extension.js') {
  const tree = parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true });
  const replacements = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'Property' && (node.key?.name === 'func' || node.key?.value === 'func') && ['FunctionExpression', 'ArrowFunctionExpression'].includes(node.value.type)) {
      replacements.push({ start: node.value.start, end: node.value.end, code: source.slice(node.value.start, node.value.end) });
      return;
    }
    if (node.type === 'FunctionDeclaration' && node.id?.name === 'browserAuth') {
      replacements.push({ start: node.start, end: node.end, code: source.slice(node.start, node.end), declaration: true });
      return;
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') walk(value);
    }
  }
  walk(tree);
  let input = source;
  replacements.sort((a, b) => b.start - a.start).forEach((item, index) => {
    item.marker = '__LX_SERIALIZED_' + index + '__';
    const code = item.declaration ? 'const browserAuth = ' + item.marker + ';' : item.marker;
    input = input.slice(0, item.start) + code + input.slice(item.end);
  });
  // UI/vendor hot paths stay compact without runtime string decryption.
  const sensitive = /(?:k9m2vx|license-policy|session-refresh-background)\.js$/.test(filename);
  const apiStrings = sensitive || /zokys-pool-fetch-patch\.js$/.test(filename);
  let result = JavaScriptObfuscator.obfuscate(input, {
    compact: true, target: 'browser-no-eval', seed: 63836,
    identifierNamesGenerator: 'hexadecimal', identifiersPrefix: 'lx' + Buffer.from(filename).toString('hex').slice(-14),
    renameGlobals: false, renameProperties: false, reservedNames: ['^__LX_SERIALIZED_'],
    stringArray: apiStrings, stringArrayThreshold: 1, stringArrayEncoding: sensitive ? ['rc4'] : apiStrings ? ['base64'] : [],
    rotateStringArray: true, shuffleStringArray: true, splitStrings: false,
    controlFlowFlattening: sensitive, controlFlowFlatteningThreshold: 0.15,
    deadCodeInjection: false, selfDefending: false, debugProtection: false,
    disableConsoleOutput: false, transformObjectKeys: false, unicodeEscapeSequence: false,
  }).getObfuscatedCode();
  for (const item of replacements) {
    if (!result.includes(item.marker)) throw new Error('Lost serialized function in ' + filename);
    result = result.split(item.marker).join('(' + item.code + ')');
  }
  parse(result, { ecmaVersion: 'latest', sourceType: 'script' });
  return result;
}

async function directory(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const file = join(path, entry.name);
    if (entry.isDirectory()) await directory(file);
    else if (entry.name.endsWith('.js')) await writeFile(file, protect(await readFile(file, 'utf8'), file));
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw new Error('A staging directory is required');
  await directory(resolve(process.argv[2]));
  console.log('Protected JavaScript generated without eval; serialized Chrome functions preserved.');
}
