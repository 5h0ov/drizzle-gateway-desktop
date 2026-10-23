// Lock guard: stops Drizzle's schema load from hanging behind a queued schema change.
//
// Several catalog functions Drizzle's Postgres introspection calls (pg_get_expr,
// pg_get_constraintdef, pg_get_viewdef, the pg_policies view) briefly take a read lock on
// the table they describe. When an ALTER/DROP is queued for a table (e.g. a db:push waiting
// behind a pg_dump backup), those reads queue behind it, and since the gateway uses a single
// connection per database, the whole sidebar stays on "loading" until the backup ends.
//
// The studio bundle patch skips tables that have an exclusive lock held or queued, so they
// load without defaults/indexes/constraints/policies/view text during the stall and everything
// else loads normally. The server patch adds a lock_timeout as a backstop for anything else.
//
// Usage: imported by update-gateway.mjs, or `bun scripts/lock-guard.mjs <assets/index-*.js>`
// to patch an already-extracted bundle in place.
import fs from "node:fs";

const MARKER = "/* gw-lock-guard */";
const LOCK_TIMEOUT_MS = 10_000;

// Tables in this database with an AccessExclusiveLock held or waiting (the only mode that
// conflicts with a read lock). Uncorrelated, so Postgres evaluates it once per query.
const LOCKED_TABLES = `(${MARKER} SELECT l.relation FROM pg_catalog.pg_locks l WHERE l.locktype OPERATOR(pg_catalog.=) 'relation' AND l.mode OPERATOR(pg_catalog.=) 'AccessExclusiveLock' AND l.database OPERATOR(pg_catalog.=) (SELECT d.oid FROM pg_catalog.pg_database d WHERE d.datname OPERATOR(pg_catalog.=) pg_catalog.current_database()))`;

// pg_get_viewdef also locks every relation the view reads from, not just the view itself
const VIEW_SOURCES_UNLOCKED = `NOT EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite r JOIN pg_catalog.pg_depend dep ON dep.classid OPERATOR(pg_catalog.=) 'pg_catalog.pg_rewrite'::pg_catalog.regclass AND dep.objid OPERATOR(pg_catalog.=) r.oid WHERE r.ev_class OPERATOR(pg_catalog.=) pg_class.oid AND dep.refobjid IN ${LOCKED_TABLES})`;

const STUDIO_PATCHES = [
  {
    name: "column defaults (all tables)",
    find: /pg_catalog\.pg_attrdef;/g,
    replace: `pg_catalog.pg_attrdef WHERE adrelid NOT IN ${LOCKED_TABLES};`,
  },
  {
    name: "column defaults (selected tables)",
    find: /( adrelid IN \$\{[\w$]+\})/g,
    replace: `$1 AND adrelid NOT IN ${LOCKED_TABLES}`,
  },
  {
    name: "index expressions",
    find: /(pg_index\.indexrelid OPERATOR\(pg_catalog\.=\) pg_class\.oid)/g,
    replace: `$1 AND pg_index.indrelid NOT IN ${LOCKED_TABLES}`,
  },
  {
    name: "constraints",
    find: /( conrelid IN \$\{[\w$]+\})/g,
    replace: `$1 AND conrelid NOT IN ${LOCKED_TABLES}`,
  },
  {
    name: "RLS policies",
    find: /FROM pg_catalog\.pg_policies/g,
    replace: `FROM pg_catalog.pg_policies WHERE (pg_catalog.quote_ident(schemaname) OPERATOR(pg_catalog.||) '.' OPERATOR(pg_catalog.||) pg_catalog.quote_ident(tablename))::pg_catalog.regclass::pg_catalog.oid NOT IN ${LOCKED_TABLES}`,
  },
  {
    name: "view definitions",
    find: /THEN pg_catalog\.pg_get_viewdef\(pg_class\.oid, true\)/g,
    replace: `THEN CASE WHEN pg_class.oid NOT IN ${LOCKED_TABLES} AND ${VIEW_SOURCES_UNLOCKED} THEN pg_catalog.pg_get_viewdef(pg_class.oid, true) END`,
  },
];

// Drizzle has two Postgres introspection code paths, so each query appears twice
const EXPECTED_STUDIO_MATCHES = 2;

const SERVER_PATCH = {
  name: "postgres pool lock_timeout",
  find: /max: 1,\n(\s*)types: postgresPreparedTypes/g,
  replace: `max: 1,\n$1lock_timeout: ${LOCK_TIMEOUT_MS},\n$1types: postgresPreparedTypes`,
  // primary + secondary pool, each in connection-string and host/port form
  expected: 4,
};

function applyPatch(code, { name, find, replace }, expected) {
  const count = code.match(find)?.length ?? 0;
  if (count !== expected) {
    throw new Error(
      `lock-guard: expected ${expected} match(es) for "${name}", found ${count}. ` +
        "Upstream Drizzle Gateway changed this query; update scripts/lock-guard.mjs."
    );
  }
  return code.replace(find, replace);
}

// The introspection queries live in a web worker whose source is embedded in the bundle as a
// single-quoted string, so inserted SQL quotes must be escaped (\' is also valid in templates)
const escapeQuotes = (patch) => ({
  ...patch,
  replace: patch.replace.replaceAll("'", "\\'"),
});

export function isStudioBundle(code) {
  return code.includes("pg_catalog.pg_attrdef");
}

export function patchStudioBundle(code) {
  if (code.includes(MARKER)) {
    return code;
  }
  let patched = code;
  for (const patch of STUDIO_PATCHES) {
    patched = applyPatch(patched, escapeQuotes(patch), EXPECTED_STUDIO_MATCHES);
  }
  return patched;
}

export function patchServerCode(code) {
  if (code.includes(`lock_timeout: ${LOCK_TIMEOUT_MS}`)) {
    return code;
  }
  return applyPatch(code, SERVER_PATCH, SERVER_PATCH.expected);
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("Usage: bun scripts/lock-guard.mjs <assets/index-*.js>");
    process.exit(1);
  }
  for (const file of files) {
    const code = fs.readFileSync(file, "utf8");
    if (!isStudioBundle(code)) {
      console.log(`Skipped ${file} (not the studio bundle)`);
      continue;
    }
    if (code.includes(MARKER)) {
      console.log(`Lock guard already applied to ${file}`);
      continue;
    }
    fs.writeFileSync(file, patchStudioBundle(code));
    console.log(`Applied lock guard to ${file}`);
  }
}
