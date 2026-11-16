// Lock guard: stops Drizzle's schema load from hanging behind a queued schema change.
//
// Several catalog functions Drizzle's Postgres introspection calls (pg_get_expr,
// pg_get_constraintdef, pg_get_viewdef, pg_get_partkeydef, the pg_policies view) briefly take
// a read lock on the table they describe. When an ALTER/DROP is queued for a table (e.g. a
// db:push waiting behind a pg_dump backup), those reads queue behind it, and since the gateway
// uses a single connection per database, the whole sidebar stays on "loading" until the
// backup ends.
//
// The studio bundle patch skips tables that have an exclusive lock held or queued, so they
// load without defaults/indexes/constraints/policies/view text during the stall and everything
// else loads normally. The server patch adds a lock_timeout as a backstop for anything else.
//
// Drizzle Gateway's code changes between releases, so each patch set is a list of layouts
// (newest first); the first layout whose patterns all match the expected counts is applied.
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

const defaultsSelected = {
  name: "column defaults (selected tables)",
  find: /( adrelid IN \$\{[\w$]+\})/g,
  replace: `$1 AND adrelid NOT IN ${LOCKED_TABLES}`,
};
const indexExpressions = {
  name: "index expressions",
  find: /(pg_index\.indexrelid OPERATOR\(pg_catalog\.=\) pg_class\.oid)/g,
  replace: `$1 AND pg_index.indrelid NOT IN ${LOCKED_TABLES}`,
};
const constraints = {
  name: "constraints",
  find: /( conrelid IN \$\{[\w$]+\})/g,
  replace: `$1 AND conrelid NOT IN ${LOCKED_TABLES}`,
};
const policies = {
  name: "RLS policies",
  find: /FROM pg_catalog\.pg_policies/g,
  replace: `FROM pg_catalog.pg_policies WHERE (pg_catalog.quote_ident(schemaname) OPERATOR(pg_catalog.||) '.' OPERATOR(pg_catalog.||) pg_catalog.quote_ident(tablename))::pg_catalog.regclass::pg_catalog.oid NOT IN ${LOCKED_TABLES}`,
};
const viewDefinitions = {
  name: "view definitions",
  find: /THEN pg_catalog\.pg_get_viewdef\(pg_class\.oid, true\)/g,
  replace: `THEN CASE WHEN pg_class.oid NOT IN ${LOCKED_TABLES} AND ${VIEW_SOURCES_UNLOCKED} THEN pg_catalog.pg_get_viewdef(pg_class.oid, true) END`,
};

const STUDIO_LAYOUTS = [
  {
    // Drizzle Gateway 1.8+: one introspection path, plus partition keys and bounds
    name: "1.8+",
    patches: [
      { ...defaultsSelected, expected: 1 },
      { ...indexExpressions, expected: 1 },
      { ...constraints, expected: 1 },
      { ...policies, expected: 1 },
      { ...viewDefinitions, expected: 1 },
      {
        name: "table partition keys",
        find: /THEN pg_catalog\.pg_get_partkeydef\(pg_class\.oid\)/g,
        replace: `THEN CASE WHEN pg_class.oid NOT IN ${LOCKED_TABLES} THEN pg_catalog.pg_get_partkeydef(pg_class.oid) END`,
        expected: 1,
      },
      {
        name: "partition bounds",
        find: /pg_catalog\.pg_get_expr\(child\.relpartbound, child\.oid\)/g,
        replace: `CASE WHEN child.oid NOT IN ${LOCKED_TABLES} THEN pg_catalog.pg_get_expr(child.relpartbound, child.oid) END`,
        expected: 1,
      },
      {
        name: "partition keys",
        find: /THEN pg_catalog\.pg_get_partkeydef\(child\.oid\)/g,
        replace: `THEN CASE WHEN child.oid NOT IN ${LOCKED_TABLES} THEN pg_catalog.pg_get_partkeydef(child.oid) END`,
        expected: 1,
      },
    ],
  },
  {
    // Drizzle Gateway 1.6: two introspection code paths, so each query appears twice
    name: "1.6",
    patches: [
      {
        name: "column defaults (all tables)",
        find: /pg_catalog\.pg_attrdef;/g,
        replace: `pg_catalog.pg_attrdef WHERE adrelid NOT IN ${LOCKED_TABLES};`,
        expected: 2,
      },
      { ...defaultsSelected, expected: 2 },
      { ...indexExpressions, expected: 2 },
      { ...constraints, expected: 2 },
      { ...policies, expected: 2 },
      { ...viewDefinitions, expected: 2 },
    ],
  },
];

// Merges the timeout into any `options` the connection URL already carries, since an explicit
// options config replaces the URL's
const SERVER_HELPER = `
function __gwLockTimeoutOptions(url) {
  let existing = "";
  if (url) {
    try {
      existing = new URL(url).searchParams.get("options") ?? "";
    } catch {}
  }
  return [existing, "-c lock_timeout=${LOCK_TIMEOUT_MS}"].filter(Boolean).join(" ");
}
`;

const SERVER_LAYOUTS = [
  {
    // Drizzle Gateway 1.8+: @drizzle-team/minipg, primary + secondary pool in URL and host form
    name: "1.8+",
    patches: [
      {
        name: "postgres pool lock_timeout (connection URL)",
        // Bare createPool only: MySQL's is called as import_promise.createPool with the same fields
        find: /((?<![\w$.])createPool\(\{\n(\s*)url: baseCredentials\.url,)/g,
        replace: "$1\n$2options: __gwLockTimeoutOptions(baseCredentials.url),",
        expected: 2,
      },
      {
        name: "postgres pool lock_timeout (host/port)",
        find: /((?<![\w$.])createPool\(\{\n(\s*)host: dbCredentials\.host \|\| undefined,)/g,
        replace: "$1\n$2options: __gwLockTimeoutOptions(),",
        expected: 2,
      },
    ],
    append: SERVER_HELPER,
  },
  {
    // Drizzle Gateway 1.6: node-postgres
    name: "1.6",
    patches: [
      {
        name: "postgres pool lock_timeout",
        find: /max: 1,\n(\s*)types: postgresPreparedTypes/g,
        replace: `max: 1,\n$1lock_timeout: ${LOCK_TIMEOUT_MS},\n$1types: postgresPreparedTypes`,
        expected: 4,
      },
    ],
  },
];

const countMatches = (code, find) => code.match(find)?.length ?? 0;

function applyLayouts(code, layouts, kind, transform = (p) => p) {
  const mismatches = [];
  for (const layout of layouts) {
    const failed = layout.patches.filter(
      (p) => countMatches(code, p.find) !== p.expected
    );
    if (failed.length > 0) {
      mismatches.push(
        `${layout.name}: ${failed.map((p) => `"${p.name}" found ${countMatches(code, p.find)}/${p.expected}`).join(", ")}`
      );
      continue;
    }
    let patched = code;
    for (const patch of layout.patches) {
      const { find, replace } = transform(patch);
      patched = patched.replace(find, replace);
    }
    return { code: patched + (layout.append ?? ""), layout: layout.name };
  }
  throw new Error(
    `lock-guard: no known ${kind} layout matched (${mismatches.join("; ")}). ` +
      "Upstream Drizzle Gateway changed these queries; update scripts/lock-guard.mjs."
  );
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
  return applyLayouts(code, STUDIO_LAYOUTS, "studio bundle", escapeQuotes).code;
}

export function patchServerCode(code) {
  if (
    code.includes("__gwLockTimeoutOptions") ||
    code.includes(`lock_timeout: ${LOCK_TIMEOUT_MS}`)
  ) {
    return code;
  }
  return applyLayouts(code, SERVER_LAYOUTS, "server").code;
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
