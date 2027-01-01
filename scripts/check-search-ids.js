// Checks that searching for a rule ID returns that rule's own page first, and
// that the files behind the search still belong together:
//   * both Docsy overrides were copied from the Docsy version in go.mod
//   * the built site loads the Lunr version this script ranks with
// Run `hugo --minify` first, then `npm run check:search`. It also runs weekly
// in .github/workflows/search-check.yaml.
//
// Mirrors the index fields and query of Docsy v0.19.0's offline-search.js plus
// the `id` field added in this site's override (assets/js/offline-search.js).
// The field list is compared with that file; the query is not, so keep it in
// sync by hand.
'use strict';

const fs = require('fs');
const path = require('path');
const lunr = require('lunr');

const PUBLIC_DIR = 'public';
const CONTENT_DIR = 'content/docs/analyzers';
const SEARCH_SCRIPT = 'assets/js/offline-search.js';
const INDEX_TEMPLATE = 'assets/json/offline-search-index.json';
const DOCS_PAGE = path.posix.join(PUBLIC_DIR, 'docs', 'index.html');
const FIELD_BOOSTS = {
  id: 10,
  title: 5,
  categories: 3,
  tags: 3,
  description: 2,
  body: 1,
};
const RULE_ID = /^[A-Z]{2}\d{4}$/;
const RULE_REF = /^\/docs\/analyzers\/[^/]+\/[a-z]{2}\d{4}\/$/;

function printGroup(heading, lines) {
  console.error(`${heading}\n${lines.map((line) => `  ${line}`).join('\n')}`);
}

// Filled in before the first check that can abort.
let docsyDrift = [];

// Aborts the check. A Docsy upgrade is the likely cause when a later step
// fails outright (renamed index, changed field list), so the drift goes with
// the message.
function fail(message) {
  console.error(message);
  if (docsyDrift.length > 0) {
    printGroup('Docsy version drift:', docsyDrift);
  }
  process.exit(1);
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
}

function findIndexFile() {
  const files = fs.existsSync(PUBLIC_DIR)
    ? fs
        .readdirSync(PUBLIC_DIR)
        .filter((f) => /^offline-search-index.*\.json$/.test(f))
    : [];
  if (files.length === 0) {
    fail(
      `No ${PUBLIC_DIR}/offline-search-index*.json found. Run \`hugo --minify\` first.`,
    );
  }
  if (files.length === 1) {
    return files[0];
  }
  // Hugo leaves the fingerprinted files of earlier builds in public/, so take
  // the one the built site refers to.
  console.warn(
    `Warning: earlier builds left stale search index files in ${PUBLIC_DIR}/: ${files.join(', ')}. Using the one ${DOCS_PAGE} refers to.`,
  );
  const html = readIfExists(DOCS_PAGE);
  const current = files.filter((f) => html.includes(f));
  if (current.length !== 1) {
    fail(
      `Cannot tell which search index is current: ${files.join(', ')}. Delete ${PUBLIC_DIR}/ and run \`hugo --minify\`.`,
    );
  }
  return current[0];
}

// Guards against a Docsy re-sync that drops the override's `id` field: the
// fields the site registers must be the ones indexed below.
function checkFieldList() {
  const source = fs.readFileSync(SEARCH_SCRIPT, 'utf8');
  // Anchored to the line start, so commented-out fields do not count.
  const calls = source.matchAll(
    /^[ \t]*this\.field\(\s*['"](\w+)['"]\s*(?:,\s*\{\s*boost:\s*([\d.]+)\s*,?\s*\}\s*)?\)/gm,
  );
  const describe = (fields) =>
    fields
      .map(([name, boost]) => `${name} ${boost}`)
      .sort()
      .join(', ');
  const actual = describe(
    Array.from(calls, ([, name, boost]) => [name, Number(boost ?? 1)]),
  );
  const expected = describe(Object.entries(FIELD_BOOSTS));
  if (actual !== expected) {
    fail(
      `${SEARCH_SCRIPT} does not register the fields this check indexes.\n  expected: ${expected}\n  found:    ${actual || 'none'}\nRestore the marked \`id\` edit, or update FIELD_BOOSTS in this script.`,
    );
  }
}

// The overrides keep shadowing the theme files after a Docsy upgrade, and the
// build stays green. Their headers name the version they were copied from.
function findDocsyDrift() {
  const [, required] =
    readIfExists('go.mod').match(
      /^\s*(?:require\s+)?github\.com\/docsy\/docsy\/theme\s+(v\S+)/m,
    ) ?? [];
  if (!required) {
    return ['go.mod names no github.com/docsy/docsy/theme version'];
  }
  const drift = [];
  for (const file of [SEARCH_SCRIPT, INDEX_TEMPLATE]) {
    const [, copied] =
      readIfExists(file).match(/Copied from Docsy (v\S+)/) ?? [];
    if (copied !== required) {
      drift.push(
        `${file} names ${copied ?? 'no Docsy version'}, go.mod names ${required}`,
      );
    }
  }
  if (drift.length > 0) {
    drift.push(
      'Re-sync both overrides, the field list and query in this script, and the lunr pin in package.json: see "Offline search overrides" in CLAUDE.md.',
    );
  }
  return drift;
}

// A ranking computed with another Lunr version says nothing about the site.
function findLunrDrift() {
  const [, loaded] =
    readIfExists(DOCS_PAGE).match(/unpkg\.com\/lunr@(\d+\.\d+\.\d+)/) ?? [];
  if (loaded === lunr.version) {
    return [];
  }
  return [
    `${DOCS_PAGE} loads ${loaded ? `lunr ${loaded}` : 'no lunr version from unpkg'}, this check uses lunr ${lunr.version}`,
    'Set the lunr devDependency in package.json to the version the site loads.',
  ];
}

// Before anything that can abort, so a wrong working directory is reported
// without a false drift.
for (const required of ['go.mod', SEARCH_SCRIPT, INDEX_TEMPLATE, CONTENT_DIR]) {
  if (!fs.existsSync(required)) {
    fail(`No ${required} found. Run this from the repository root.`);
  }
}
docsyDrift = findDocsyDrift();
checkFieldList();

const indexFile = path.join(PUBLIC_DIR, findIndexFile());
const data = JSON.parse(fs.readFileSync(indexFile, 'utf8'));

const idx = lunr(function () {
  this.ref('ref');
  for (const [name, boost] of Object.entries(FIELD_BOOSTS)) {
    this.field(name, { boost });
  }
  data.forEach((doc) => this.add(doc));
});

function search(text) {
  return idx.query((q) => {
    lunr.tokenizer(text.toLowerCase()).forEach((token) => {
      const queryString = token.toString();
      q.term(queryString, { boost: 100 });
      q.term(queryString, {
        wildcard: lunr.Query.wildcard.LEADING | lunr.Query.wildcard.TRAILING,
        boost: 10,
      });
      q.term(queryString, { editDistance: 2 });
    });
  });
}

// The rule pages come from content, not from the index, so a page that never
// reached the index is reported instead of skipped. That includes, on purpose,
// a page with `draft = true` or a future date: it is not in the production
// index, and drafts are not supported for rule pages.
function findRulePages() {
  const pages = new Map();
  for (const cop of fs.readdirSync(CONTENT_DIR, { withFileTypes: true })) {
    if (!cop.isDirectory()) {
      continue;
    }
    const copDir = path.join(CONTENT_DIR, cop.name);
    for (const entry of fs.readdirSync(copDir, { withFileTypes: true })) {
      const isPage = entry.isDirectory()
        ? fs.existsSync(path.join(copDir, entry.name, 'index.md'))
        : entry.name.endsWith('.md');
      const id = path.basename(entry.name, '.md').toUpperCase();
      if (isPage && RULE_ID.test(id)) {
        pages.set(`/docs/analyzers/${cop.name}/${id}/`.toLowerCase(), id);
      }
    }
  }
  return pages;
}

const rulePages = findRulePages();
if (rulePages.size === 0) {
  fail(`No rule pages found in ${CONTENT_DIR}.`);
}

const docs = new Map(data.map((doc) => [doc.ref, doc]));
const notIndexed = [];
const missingId = [];
const wrongId = [];
const notFirst = [];
// Without any id the template is at fault, not the pages. Report that once,
// instead of every page as missing its id and not ranking first.
const noIds = data.length > 0 && !data.some((doc) => doc.id);
for (const [ref, id] of rulePages) {
  const doc = docs.get(ref);
  if (!doc) {
    notIndexed.push(`${id} ${ref}`);
    continue;
  }
  if (!doc.id) {
    if (!noIds) {
      missingId.push(`${id} ${ref}`);
    }
  } else if (doc.id.toUpperCase() !== id) {
    wrongId.push(`${id} has id '${doc.id}'`);
  }
  // One search per ID: the theme lowercases the query, so case cannot matter.
  const rank = search(id).findIndex((result) => result.ref === ref) + 1;
  if (rank !== 1) {
    notFirst.push(`${id}: ${rank ? `rank ${rank}` : 'not matched'}`);
  }
}
const notInContent = [...docs.keys()].filter(
  (ref) => RULE_REF.test(ref) && !rulePages.has(ref),
);

const failures = [
  ['Docsy version drift:', docsyDrift],
  ['Lunr version drift:', findLunrDrift()],
  [
    'No search index entry has an id:',
    noIds
      ? [`${INDEX_TEMPLATE} lost its "id" entry. Restore the marked edit.`]
      : [],
  ],
  ['Rule page is not in the search index:', notIndexed],
  ['Search index entry has no rule page in content:', notInContent],
  ['Missing id in the front matter [params]:', missingId],
  ['Front matter id does not match the page:', wrongId],
  ['Own page is not the first result:', noIds ? [] : notFirst],
].filter(([, lines]) => lines.length > 0);

const ranked = rulePages.size - notIndexed.length - notFirst.length;
console.log(`${ranked}/${rulePages.size} rank first`);
for (const [heading, lines] of failures) {
  printGroup(heading, lines);
}
if (failures.length > 0) {
  process.exitCode = 1;
}
