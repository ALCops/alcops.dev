// Checks that searching for a rule ID returns that rule's own page first.
// Run `hugo --minify` first, then `npm run check:search`.
//
// Mirrors the index fields and query of Docsy v0.19.0's offline-search.js plus
// the `id` field added in this site's override (assets/js/offline-search.js).
// The field list is compared with that file; the query is not, so keep it in
// sync by hand. The lunr devDependency must match the version Docsy's head.html
// loads from unpkg.
'use strict';

const fs = require('fs');
const path = require('path');
const lunr = require('lunr');

const PUBLIC_DIR = 'public';
const CONTENT_DIR = 'content/docs/analyzers';
const SEARCH_SCRIPT = 'assets/js/offline-search.js';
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

function fail(message) {
  console.error(message);
  process.exit(1);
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
  const page = path.join(PUBLIC_DIR, 'docs', 'index.html');
  const html = fs.existsSync(page) ? fs.readFileSync(page, 'utf8') : '';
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
  if (!fs.existsSync(SEARCH_SCRIPT)) {
    fail(`No ${SEARCH_SCRIPT} found. Run this from the repository root.`);
  }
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

if (!fs.existsSync(CONTENT_DIR)) {
  fail(`No ${CONTENT_DIR} folder found. Run this from the repository root.`);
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
for (const [ref, id] of rulePages) {
  const doc = docs.get(ref);
  if (!doc) {
    notIndexed.push(`${id} ${ref}`);
    continue;
  }
  if (!doc.id) {
    missingId.push(`${id} ${ref}`);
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
  ['Rule page is not in the search index:', notIndexed],
  ['Search index entry has no rule page in content:', notInContent],
  ['Missing id in the front matter [params]:', missingId],
  ['Front matter id does not match the page:', wrongId],
  ['Own page is not the first result:', notFirst],
].filter(([, lines]) => lines.length > 0);

const ranked = rulePages.size - notIndexed.length - notFirst.length;
console.log(`${ranked}/${rulePages.size} rank first`);
for (const [heading, lines] of failures) {
  console.error(`${heading}\n${lines.map((line) => `  ${line}`).join('\n')}`);
}
if (failures.length > 0) {
  process.exitCode = 1;
}
