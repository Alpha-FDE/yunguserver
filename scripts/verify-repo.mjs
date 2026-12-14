#!/usr/bin/env node
/**
 * AlphaFDE Studio — zero-dependency repository guard.
 *
 * Enforces the invariants that used to live only in prose:
 *   1. package.json has no production dependencies;
 *   2. static_db.json is structurally valid and benefit flags are consistent;
 *   3. no runtime artifacts (.db/.sqlite/.jsonl/.log/.env) or secret/PII leaks;
 *   4. removed agent documents stay removed, AGENTS.md stays under 2 KiB,
 *      and every local Markdown link resolves.
 *
 * Only Node.js built-in modules are used.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IGNORED_DIRS = new Set(["node_modules", "dist", ".git", "coverage", ".cache"]);
const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".tiff",
  ".woff", ".woff2", ".ttf", ".otf", ".eot", ".pdf", ".zip", ".gz",
  ".tar", ".bz2", ".7z", ".mp3", ".mp4", ".mov", ".webm", ".wasm"
]);
const FORBIDDEN_DOCUMENTS = [
  "CLI_DOCKER_SOP.md",
  "skills.md",
  "POLICY_COLLECTION_SOP.md",
  "docs/OPEN_SOURCE_READINESS.md"
];
// Basenames are enough to catch both `docs/OPEN_SOURCE_READINESS.md` and plain references.
const FORBIDDEN_DOCUMENT_REFERENCES = [
  "CLI_DOCKER_SOP.md",
  "skills.md",
  "POLICY_COLLECTION_SOP.md",
  "OPEN_SOURCE_READINESS.md"
];
const RUNTIME_EXTENSIONS = [".db", ".db-journal", ".db-wal", ".db-shm", ".sqlite", ".sqlite3", ".jsonl", ".log"];
const URGENCIES = new Set(["urgent", "watch", "ok", "expired"]);
const LIFECYCLES = new Set(["active", "expiring", "expired", "superseded"]);
const BENEFITS = new Set(["both", "park", "enterprise", "all"]);
const MATCH_STATES = new Set(["符合", "排除", "待核验", "待检验", "待审核", "已审核", "已确认"]);
const SOP_STATUSES = new Set(["active", "passed", "rejected"]);
const PHONE_PATTERN = /(?<![0-9])1[3-9][0-9]{9}(?![0-9])/g;
const PRIVATE_KEY_PATTERN = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const TOKEN_PATTERN = /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})\b/;
const GENERIC_SECRET_PATTERN = /\bsk-[A-Za-z0-9]{32,}\b/;

const failures = [];
let passedChecks = 0;

function must(condition, message) {
  if (!condition) throw new Error(message);
}

function check(label, fn) {
  try {
    fn();
    passedChecks += 1;
    console.log(`[ok] ${label}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    failures.push(`${label}: ${message}`);
    console.error(`[fail] ${label}: ${message}`);
  }
}

function readJson(relativePath) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relativePath), "utf8"));
}

function toRelative(absolutePath) {
  return path.relative(ROOT, absolutePath).split(path.sep).join("/");
}

function walk(directory, results = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walk(path.join(directory, entry.name), results);
    } else if (entry.isFile()) {
      results.push(path.join(directory, entry.name));
    }
  }
  return results;
}

function trackedFiles() {
  const result = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
  if (result.status === 0 && typeof result.stdout === "string") {
    return result.stdout.split("\0").filter(Boolean);
  }
  // Degrade gracefully for exported tarballs or restricted worktrees while
  // keeping the same strict scan: every non-ignored file is checked.
  console.warn("[verify-repo] git metadata unavailable; scanning the worktree instead");
  return walk(ROOT).map(toRelative);
}

function isForbiddenRuntimePath(relativePath) {
  const base = path.posix.basename(relativePath);
  if (base === ".env") return true;
  if (base.startsWith(".env.") && base !== ".env.example") return true;
  const lower = base.toLowerCase();
  return RUNTIME_EXTENSIONS.some(extension => lower.endsWith(extension));
}

function checkPackageDependencies() {
  const pkg = readJson("package.json");
  const dependencies = pkg.dependencies;
  must(
    !dependencies || Object.keys(dependencies).length === 0,
    `production dependencies must stay empty, found: ${Object.keys(dependencies || {}).join(", ")}`
  );

  const lock = readJson("package-lock.json");
  const rootPackage = (lock.packages && lock.packages[""]) || {};
  const lockedDependencies = rootPackage.dependencies;
  must(
    !lockedDependencies || Object.keys(lockedDependencies).length === 0,
    `package-lock.json declares production dependencies: ${Object.keys(lockedDependencies || {}).join(", ")}`
  );
}

function checkStaticDb() {
  const data = readJson("static_db.json");
  for (const key of ["radar", "companies", "all_matches"]) {
    must(Array.isArray(data[key]), `static_db.json.${key} must be an array`);
  }

  const companyIds = new Set();
  for (const company of data.companies) {
    must(typeof company.id === "string" && company.id.length > 0, "company id is missing");
    must(!companyIds.has(company.id), `duplicate company id: ${company.id}`);
    must(typeof company.code === "string" && company.code.length > 0, `company ${company.id} code is missing`);
    companyIds.add(company.id);
  }

  const policyIds = new Set();
  for (const policy of data.radar) {
    must(typeof policy.id === "string" && policy.id.length > 0, "policy id is missing");
    must(!policyIds.has(policy.id), `duplicate policy id: ${policy.id}`);
    must(typeof policy.title === "string" && policy.title.length > 0, `policy ${policy.id} title is missing`);
    must(typeof policy.channel === "string" && policy.channel.length > 0, `policy ${policy.id} channel is missing`);
    must(URGENCIES.has(policy.urgency), `policy ${policy.id} has invalid urgency: ${policy.urgency}`);
    must(typeof policy.helps_park === "boolean", `policy ${policy.id} helps_park must be boolean`);
    must(typeof policy.helps_enterprise === "boolean", `policy ${policy.id} helps_enterprise must be boolean`);
    if (policy.lifecycle_status !== undefined) {
      must(LIFECYCLES.has(policy.lifecycle_status), `policy ${policy.id} has invalid lifecycle_status: ${policy.lifecycle_status}`);
    }
    if (policy.days_left !== undefined && policy.days_left !== null) {
      must(Number.isFinite(policy.days_left), `policy ${policy.id} days_left must be a finite number or null`);
    }
    if (policy.benefit !== undefined) {
      must(BENEFITS.has(policy.benefit), `policy ${policy.id} has invalid benefit: ${policy.benefit}`);
    }
    if (policy.benefit === "park") {
      must(policy.helps_park === true, `policy ${policy.id} declares benefit=park without helps_park=true`);
    }
    if (policy.benefit === "enterprise") {
      must(policy.helps_enterprise === true, `policy ${policy.id} declares benefit=enterprise without helps_enterprise=true`);
    }
    if (policy.benefit === "both") {
      must(
        policy.helps_park === true && policy.helps_enterprise === true,
        `policy ${policy.id} declares benefit=both without both help flags`
      );
    }
    if (policy.helps_park === false && policy.helps_enterprise === false) {
      must(
        policy.lifecycle_status === "expired" || policy.lifecycle_status === "superseded",
        `policy ${policy.id} helps neither side but is not expired or superseded`
      );
    }
    if (policy.company_ids !== undefined) {
      must(Array.isArray(policy.company_ids), `policy ${policy.id} company_ids must be an array`);
      for (const companyId of policy.company_ids) {
        must(companyIds.has(companyId), `policy ${policy.id} references unknown company: ${companyId}`);
      }
    }
    policyIds.add(policy.id);
  }

  const matchIds = new Set();
  for (const match of data.all_matches) {
    must(typeof match.id === "string" && match.id.length > 0, "match id is missing");
    must(!matchIds.has(match.id), `duplicate match id: ${match.id}`);
    must(policyIds.has(match.radar_id), `match ${match.id} references unknown radar_id: ${match.radar_id}`);
    must(companyIds.has(match.company_id), `match ${match.id} references unknown company_id: ${match.company_id}`);
    must(MATCH_STATES.has(match.state), `match ${match.id} has invalid state: ${match.state}`);
    must(Number.isInteger(match.sop_step) && match.sop_step >= 0 && match.sop_step <= 4, `match ${match.id} has invalid sop_step`);
    must(SOP_STATUSES.has(match.sop_status), `match ${match.id} has invalid sop_status: ${match.sop_status}`);
    matchIds.add(match.id);
  }
}

function checkRuntimeArtifacts() {
  for (const relativePath of trackedFiles()) {
    must(!isForbiddenRuntimePath(relativePath), `tracked runtime artifact: ${relativePath}`);
  }
  for (const absolutePath of walk(ROOT)) {
    const relativePath = toRelative(absolutePath);
    must(!isForbiddenRuntimePath(relativePath), `runtime artifact present in the worktree: ${relativePath}`);
  }
}

function checkSecretsAndPii() {
  const candidates = new Set(trackedFiles().map(relativePath => path.join(ROOT, relativePath)));
  for (const absolutePath of walk(ROOT)) candidates.add(absolutePath);

  for (const absolutePath of candidates) {
    if (!absolutePath.startsWith(ROOT + path.sep)) continue;
    if (BINARY_EXTENSIONS.has(path.extname(absolutePath).toLowerCase())) continue;

    let stat;
    try {
      stat = fs.statSync(absolutePath);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) continue;

    let text;
    try {
      text = fs.readFileSync(absolutePath, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue;

    const relativePath = toRelative(absolutePath);
    must(!PRIVATE_KEY_PATTERN.test(text), `possible private key in ${relativePath}`);
    must(!TOKEN_PATTERN.test(text), `possible access token in ${relativePath}`);
    must(!GENERIC_SECRET_PATTERN.test(text), `possible API secret in ${relativePath}`);

    const phones = text.match(PHONE_PATTERN);
    must(!phones, `unmasked phone number in ${relativePath}: ${phones ? phones[0] : ""}`);
  }
}

function normalizeLinkTarget(rawTarget) {
  let target = rawTarget.trim();
  if (target.startsWith("<") && target.endsWith(">")) {
    target = target.slice(1, -1);
  }
  const withTitle = target.match(/^(\S+)\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/);
  return withTitle ? withTitle[1] : target;
}

function extractLinks(markdown) {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, "");
  const links = [];
  const inlinePattern = /!?\[[^\]]*\]\(([^)]+)\)/g;
  let match;
  while ((match = inlinePattern.exec(withoutFences)) !== null) {
    links.push(normalizeLinkTarget(match[1]));
  }
  const referencePattern = /^ {0,3}\[[^\]]+\]:\s*(\S+)/gm;
  while ((match = referencePattern.exec(withoutFences)) !== null) {
    links.push(normalizeLinkTarget(match[1]));
  }
  return links;
}

function checkCodeReferences() {
  const productionTypeScript = walk(path.join(ROOT, "src")).filter(file => {
    return file.endsWith(".ts") && path.basename(file) !== "test.ts";
  });
  const htmlFiles = walk(ROOT).filter(file => file.toLowerCase().endsWith(".html"));

  for (const file of [...htmlFiles, ...productionTypeScript]) {
    const relativePath = toRelative(file);
    const text = fs.readFileSync(file, "utf8");
    for (const removedDocument of FORBIDDEN_DOCUMENT_REFERENCES) {
      must(
        !text.includes(removedDocument),
        `${relativePath} references removed document ${removedDocument}`
      );
    }
  }
}

function checkDocumentation() {
  for (const relativePath of FORBIDDEN_DOCUMENTS) {
    must(!fs.existsSync(path.join(ROOT, relativePath)), `removed document was reintroduced: ${relativePath}`);
  }

  const agentsPath = path.join(ROOT, "AGENTS.md");
  must(fs.existsSync(agentsPath), "AGENTS.md is missing");
  const agentsBytes = fs.statSync(agentsPath).size;
  must(agentsBytes > 0, "AGENTS.md is empty");
  must(agentsBytes <= 2048, `AGENTS.md is ${agentsBytes} bytes; the hard limit is 2048`);

  const markdownFiles = walk(ROOT).filter(file => file.toLowerCase().endsWith(".md"));
  for (const markdownFile of markdownFiles) {
    const relativePath = toRelative(markdownFile);
    const text = fs.readFileSync(markdownFile, "utf8");

    for (const removedDocument of FORBIDDEN_DOCUMENT_REFERENCES) {
      must(!text.includes(removedDocument), `${relativePath} references removed document ${removedDocument}`);
    }

    for (const rawTarget of extractLinks(text)) {
      if (!rawTarget || rawTarget.startsWith("#")) continue;
      if (/^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(rawTarget)) continue;

      const withoutFragment = rawTarget.split("#")[0].split("?")[0];
      if (!withoutFragment) continue;

      let decoded;
      try {
        decoded = decodeURIComponent(withoutFragment);
      } catch {
        throw new Error(`${relativePath} has an invalid encoded link: ${rawTarget}`);
      }

      const resolved = decoded.startsWith("/")
        ? path.join(ROOT, decoded.slice(1))
        : path.resolve(path.dirname(markdownFile), decoded);
      must(fs.existsSync(resolved), `${relativePath} has a broken local link: ${rawTarget}`);
    }
  }
}

check("production dependencies are empty", checkPackageDependencies);
check("static_db.json is valid and benefit flags are consistent", checkStaticDb);
check("no runtime artifacts are tracked or present", checkRuntimeArtifacts);
check("no private keys or unmasked phone numbers are present", checkSecretsAndPii);
check("no removed-document references in HTML or production TypeScript", checkCodeReferences);
check("documentation guard (removed docs, AGENTS.md size, local links)", checkDocumentation);

if (failures.length > 0) {
  console.error(`\nverify-repo: ${failures.length} problem(s) found`);
  process.exitCode = 1;
} else {
  console.log(`\nverify-repo: ${passedChecks} checks passed`);
}
