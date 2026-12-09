#!/usr/bin/env node
/**
 * Checks that the usage index covers every public export, namespace, method and topic file, and
 * that each namespace row lists only methods of that namespace.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseSync } from 'oxc-parser';

import { report } from './report.mjs';
import { sourceFiles } from './sourceImports.mjs';

/** Files whose exported classes are public surfaces with their own INDEX.md row. */
const classFiles = [
  'client.ts',
  'onboarding/client.ts',
  'webhooks/receiver.ts',
  'testing/gateway.ts',
];
/** Package entry points whose runtime exports INDEX.md must mention. */
const entryFiles = ['index.ts', 'testing.ts'];
/** Consumer instruction files that INDEX.md mentions in prose; they are not usage topics. */
const consumerSideFiles = new Set(['CLAUDE.md', 'AGENTS.md']);

/** @typedef {import('oxc-parser').ParseResult} ParseResult */

/** Runtime export names of the entry point; type-only exports are skipped. @param {ParseResult} parsed */
function valueExportsOf({ module }) {
  return new Set(
    module.staticExports.flatMap(({ entries }) =>
      entries.flatMap(({ isType, exportName }) =>
        !isType && exportName.name !== null ? [exportName.name] : [],
      ),
    ),
  );
}

/** The `PaylovClient` class declaration, exported or not. @param {import('oxc-parser').Program} program */
function paylovClientClassOf(program) {
  for (const statement of program.body) {
    const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
    if (node?.type === 'ClassDeclaration' && node.id?.name === 'PaylovClient') return node;
  }
  return undefined;
}

/**
 * `[interface, property]` for a `<property>: <X>Resource` class field.
 * @param {import('oxc-parser').ClassElement} member @returns {[string, string] | undefined}
 */
function resourceFieldOf(member) {
  if (member.type !== 'PropertyDefinition' || member.key.type !== 'Identifier') return undefined;
  const type = member.typeAnnotation?.typeAnnotation;
  const name = type?.type === 'TSTypeReference' ? type.typeName : undefined;
  if (name?.type !== 'Identifier' || !name.name.endsWith('Resource')) return undefined;
  return [name.name, member.key.name];
}

/** PaylovClient's `<property>: <X>Resource` fields, keyed by the interface name. @param {ParseResult} parsed */
function namespacesOf({ program }) {
  const members = paylovClientClassOf(program)?.body.body ?? [];
  /** @type {Map<string, string>} */
  const namespaces = new Map();
  for (const member of members) {
    const field = resourceFieldOf(member);
    if (field !== undefined) namespaces.set(...field);
  }
  return namespaces;
}

/** Usage topic names INDEX.md links bare, `./`-relative or through a `usage/` path. @param {string} index */
function referencedTopicsOf(index) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const [, name] of index.matchAll(/(?:^|[\s(`["'])(?:\.\/)?([\w-]+\.md)\b/g)) {
    if (name !== undefined && !consumerSideFiles.has(name)) names.add(name);
  }
  for (const [, name] of index.matchAll(/(?:docs\/)?usage\/([\w-]+\.md)\b/g)) {
    if (name !== undefined) names.add(name);
  }
  return names;
}

/**
 * @typedef {{ name: string, doc: string }} Member
 * @typedef {{ kind: 'interface' | 'class', name: string, members: Member[] }} Surface
 */

/** @param {string} source @param {readonly { type: string, value: string, end: number }[]} docs @param {number} start */
function docBefore(source, docs, start) {
  const doc = docs.findLast((comment) => comment.end <= start);
  return doc !== undefined && source.slice(doc.end, start).trim() === '' ? doc.value : '';
}

/**
 * Exported `*Resource` interfaces with their method signatures and, in a class file, exported
 * classes with their public methods, each with the JSDoc block directly before it.
 * @param {string} source @param {ParseResult} parsed @param {boolean} withClasses @returns {Surface[]}
 */
function surfacesOf(source, { program, comments }, withClasses) {
  const docs = comments.filter(({ type, value }) => type === 'Block' && value.startsWith('*'));
  /** @type {Surface[]} */
  const surfaces = [];
  for (const statement of program.body) {
    if (statement.type !== 'ExportNamedDeclaration') continue;
    const node = statement.declaration;
    if (node?.type === 'TSInterfaceDeclaration' && node.id.name.endsWith('Resource')) {
      const members = node.body.body.flatMap((member) =>
        member.type === 'TSMethodSignature' && member.key.type === 'Identifier'
          ? [{ name: member.key.name, doc: docBefore(source, docs, member.start) }]
          : [],
      );
      surfaces.push({ kind: 'interface', name: node.id.name, members });
    }
    if (withClasses && node?.type === 'ClassDeclaration' && node.id !== null) {
      const members = node.body.body.flatMap((member) =>
        member.type === 'MethodDefinition' &&
        member.kind === 'method' &&
        !member.static &&
        member.key.type === 'Identifier' &&
        (member.accessibility ?? 'public') === 'public'
          ? [{ name: member.key.name, doc: docBefore(source, docs, member.start) }]
          : [],
      );
      surfaces.push({ kind: 'class', name: node.id.name, members });
    }
  }
  return surfaces;
}

/** Method names a namespace row lists in its first cell, after the `paylov.<namespace>` label.
 * @param {string} row
 */
function listedMethodsOf(row) {
  const cell = row.split('|')[1] ?? '';
  return [...cell.matchAll(/`(\w+)`/g)].flatMap(([, name]) => (name === undefined ? [] : [name]));
}

/**
 * A surface's methods without `@example`, those its INDEX.md row omits, and, for a namespace, the
 * names its row lists that it lacks.
 * @param {string} file @param {Surface} surface @param {readonly string[]} indexLines
 * @param {ReadonlyMap<string, string>} namespaces
 */
function surfaceProblems(file, { kind, name, members }, indexLines, namespaces) {
  /** @type {string[]} */
  const problems = [];
  const label = kind === 'interface' ? `paylov.${namespaces.get(name) ?? '?'}` : name;
  if (kind === 'interface' && !namespaces.has(name)) {
    problems.push(`${file}: ${name} is not a PaylovClient namespace`);
  }
  const row = indexLines.find((line) =>
    kind === 'interface' ? line.includes(`\`${label}\``) : line.includes(name),
  );
  for (const member of members) {
    if (!/(?:^|\s)@example\b/.test(member.doc)) {
      problems.push(`${file}: public method ${label}.${member.name} lacks @example`);
    }
    if (row !== undefined && !row.includes(`\`${member.name}\``)) {
      problems.push(`${file}: method ${member.name} not listed in the ${label} INDEX.md row`);
    }
  }
  if (kind !== 'interface' || row === undefined) return problems;
  const known = new Set(members.map((member) => member.name));
  for (const listed of listedMethodsOf(row)) {
    if (!known.has(listed))
      problems.push(`INDEX.md: the ${label} row lists ${listed}, not a method`);
  }
  return problems;
}

/** Broken topic links and topic files INDEX.md never links. @param {string} index @param {ReadonlySet<string>} topics */
function topicProblems(index, topics) {
  const referenced = referencedTopicsOf(index);
  const broken = [...referenced]
    .filter((name) => name !== 'INDEX.md' && !topics.has(name))
    .map((name) => `INDEX.md references a missing file: docs/usage/${name}`);
  const orphaned = [...topics]
    .filter((name) => !referenced.has(name))
    .map((name) => `topic file never referenced by INDEX.md: docs/usage/${name}`);
  return [...broken.toSorted(), ...orphaned.toSorted()];
}

/**
 * Gaps between the public surface and the usage index.
 * @param {{ sources: ReadonlyMap<string, string>, index: string, topics: readonly string[] }} input
 *   `sources` maps each path relative to src/ to its content; `index` is docs/usage/INDEX.md and
 *   `topics` the other Markdown file names in docs/usage/
 * @returns {{ problems: string[], summary: string }}
 */
export function docSurfaceProblems({ sources, index, topics }) {
  const missing = [...entryFiles, ...classFiles]
    .filter((file) => !sources.has(file))
    .map((file) => `src/${file} is missing`);
  const sorted = [...sources].toSorted(([a], [b]) => a.localeCompare(b));
  const parsed = new Map(sorted.map(([file, source]) => [file, parseSync(file, source)]));
  const parsedOf = (/** @type {string} */ file) => parsed.get(file) ?? parseSync(file, '');
  const unparsable = [...parsed]
    .filter(([, { errors }]) => errors.length > 0)
    .map(([file]) => `src/${file}: source cannot be parsed for the surface scan`);
  const valueExports = new Set(entryFiles.flatMap((file) => [...valueExportsOf(parsedOf(file))]));
  const namespaces = namespacesOf(parsedOf('client.ts'));
  const indexLines = index.split('\n');
  const methods = sorted.flatMap(([file, source]) =>
    surfacesOf(source, parsedOf(file), classFiles.includes(file)).flatMap((surface) =>
      surfaceProblems(file, surface, indexLines, namespaces),
    ),
  );
  const exports = [...valueExports]
    .toSorted()
    .filter((name) => !index.includes(name))
    .map((name) => `value export not mentioned in INDEX.md: ${name}`);
  const unlisted = [...namespaces.values()]
    .toSorted()
    .filter((property) => !index.includes(`paylov.${property}`))
    .map((property) => `namespace not mentioned in INDEX.md: paylov.${property}`);
  const topicFiles = new Set(topics.filter((name) => name !== 'INDEX.md'));
  const summary =
    `${valueExports.size} value exports, ${namespaces.size} namespaces, ` +
    `${topicFiles.size} topic files covered by INDEX.md`;
  return {
    problems: [
      ...missing,
      ...unparsable,
      ...methods,
      ...exports,
      ...unlisted,
      ...topicProblems(index, topicFiles),
    ],
    summary,
  };
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, '..');
  const srcDir = join(root, 'src');
  const usageDir = join(root, 'docs', 'usage');
  const sources = new Map(
    sourceFiles(srcDir).map((path) => [relative(srcDir, path), readFileSync(path, 'utf8')]),
  );
  const { problems, summary } = docSurfaceProblems({
    sources,
    index: readFileSync(join(usageDir, 'INDEX.md'), 'utf8'),
    topics: readdirSync(usageDir).filter((name) => name.endsWith('.md')),
  });
  report('check:docs', problems, summary);
}
