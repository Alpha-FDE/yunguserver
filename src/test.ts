/**
 * AlphaFDE Studio — Service and HTTP contract test suite
 *
 * The suite runs against a real HTTP server and a temporary SQLite database
 * outside the repository. It covers the repository-level invariants plus the
 * HTTP contract, state machine, stress and static-file security boundaries.
 */
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { DatabaseConnection } from "./db/connection";
import type { Policy } from "./types/schema";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "alphafde-studio-test-"));
const dbPath = path.join(tempDir, "test.db");

process.env.DB_PATH = dbPath;
process.env.HOST = "127.0.0.1";
process.env.PORT = "0";

let passed = 0;

function ok(value: unknown, label: string): void {
  if (!value) throw new Error(`Assertion failed: ${label}`);
  passed += 1;
  console.log(`[ok] ${label}`);
}

function equals(actual: unknown, expected: unknown, label: string): void {
  if (actual !== expected) {
    throw new Error(`Assertion failed: ${label} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
  }
  passed += 1;
  console.log(`[ok] ${label}`);
}

interface ApiResponse {
  status: number;
  json: any;
  text: string;
}

async function api(base: string, method: string, pathname: string, body?: string): Promise<ApiResponse> {
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = body;
  }
  const res = await fetch(`${base}${pathname}`, init);
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

/** Send a raw path without WHATWG URL dot-segment normalization. */
function rawGet(base: string, rawPath: string): Promise<{ status: number; body: string }> {
  const target = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: target.hostname, port: target.port, method: "GET", path: rawPath },
      res => {
        let body = "";
        res.on("data", chunk => { body += chunk.toString(); });
        res.on("end", () => resolve({ status: res.statusCode || 0, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function seedBenefitFixtures(conn: DatabaseConnection): Promise<void> {
  const { PolicyRepository } = await import("./repositories/policyRepository");
  const repo = new PolicyRepository(conn);

  const fixtures: Array<Pick<Policy, "id" | "title" | "benefit" | "helps_park" | "helps_enterprise">> = [
    {
      id: "test_policy_park_only",
      title: "Test fixture: park-only policy",
      benefit: "park",
      helps_park: true,
      helps_enterprise: false
    },
    {
      id: "test_policy_enterprise_only",
      title: "Test fixture: enterprise-only policy",
      benefit: "enterprise",
      helps_park: false,
      helps_enterprise: true
    }
  ];

  for (const fixture of fixtures) {
    repo.insert({
      ...fixture,
      channel: "园区服务",
      days_left: 10,
      urgency: "watch",
      value_one_liner: "Deterministic benefit-filter fixture",
      citation: "Test fixture",
      company_ids: ["corp_opc_1"]
    });

    conn.execute(
      `INSERT INTO matches (
         id, company_id, radar_id, state, label, gap, sop_step, sop_status, primary_action, draft
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [`test_match_${fixture.id}`, "corp_opc_1", fixture.id, "待核验", "初筛", null, 0, "active", "发送", null]
    );
  }
}

async function testStaticAndSecurity(base: string): Promise<void> {
  const health = await api(base, "GET", "/api/health");
  equals(health.status, 200, "GET /api/health returns 200");
  equals(health.json.ok, true, "health payload reports ok=true");
  ok(health.json.records && health.json.records.policies >= 48, "health payload reports seeded records");

  const index = await api(base, "GET", "/");
  equals(index.status, 200, "GET / returns the workspace");
  ok(!index.text.includes("skills.md"), "workspace no longer references the removed skills document");
  ok(index.text.includes("/api/health"), "workspace uses the health endpoint for connectivity");

  const traversalScreenshot = await rawGet(base, "/screenshots/%2e%2e%2f.env.example");
  equals(traversalScreenshot.status, 403, "encoded traversal under /screenshots/ returns 403");

  const literalTraversal = await rawGet(base, "/screenshots/../.env.example");
  equals(literalTraversal.status, 403, "literal .. traversal under /screenshots/ returns 403");

  const halfEncodedTraversal = await rawGet(base, "/screenshots/.%2e%2f.env.example");
  equals(halfEncodedTraversal.status, 403, "half-encoded .%2e traversal returns 403");

  const traversalLogo = await rawGet(base, "/logos/..%2f..%2fsrc%2fserver.ts");
  equals(traversalLogo.status, 403, "encoded traversal under /logos/ returns 403");

  equals((await rawGet(base, "/screenshots/")).status, 404, "bare /screenshots/ directory request returns 404");
  equals((await rawGet(base, "/logos/")).status, 404, "bare /logos/ directory request returns 404");
  equals((await rawGet(base, "/alphafde.db")).status, 404, "runtime database path is not exposed");
  equals((await rawGet(base, "/.env")).status, 404, "environment file is not exposed");
  equals((await rawGet(base, "/skills.md")).status, 404, "removed skills contract is not served");
}

async function testPolicyMatchFor(base: string): Promise<void> {
  equals((await api(base, "GET", "/api/policy_match_for")).status, 400, "policy_match_for without radar_id returns 400");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=")).status, 400, "policy_match_for with empty radar_id returns 400");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=%20%20")).status, 400, "policy_match_for with whitespace radar_id returns 400");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=missing_radar")).status, 404, "policy_match_for with unknown radar_id returns 404");

  const park = await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_park_only");
  equals(park.status, 200, "park-only fixture returns 200");
  equals(park.json.radar_id, "test_policy_park_only", "response preserves radar_id");
  equals(Object.keys(park.json).sort().join(","), "days_left,items,radar_id,urgency", "response keeps PolicyMatchForResponse shape");

  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_park_only&benefit=park")).json.items.length, 1, "benefit=park includes a park-only policy");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_park_only&benefit=enterprise")).json.items.length, 0, "benefit=enterprise excludes a park-only policy");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_park_only&benefit=both")).json.items.length, 0, "benefit=both excludes a park-only policy");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_park_only&benefit=all")).json.items.length, 1, "benefit=all does not filter");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_park_only")).json.items.length, 1, "missing benefit does not filter");

  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_enterprise_only&benefit=enterprise")).json.items.length, 1, "benefit=enterprise includes an enterprise-only policy");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_enterprise_only&benefit=park")).json.items.length, 0, "benefit=park excludes an enterprise-only policy");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_enterprise_only&benefit=both")).json.items.length, 0, "benefit=both excludes an enterprise-only policy");
  equals((await api(base, "GET", "/api/policy_match_for?radar_id=test_policy_enterprise_only&benefit=all")).json.items.length, 1, "benefit=all includes an enterprise-only policy");

  const both = await api(base, "GET", "/api/policy_match_for?radar_id=rad_hz_opc&benefit=park");
  equals(both.status, 200, "dual-benefit policy returns 200 for benefit=park");
  ok(both.json.items.length > 0, "dual-benefit policy is included for benefit=park");
  ok((await api(base, "GET", "/api/policy_match_for?radar_id=rad_hz_opc&benefit=enterprise")).json.items.length > 0, "dual-benefit policy is included for benefit=enterprise");
  ok((await api(base, "GET", "/api/policy_match_for?radar_id=rad_hz_opc&benefit=both")).json.items.length > 0, "dual-benefit policy is included for benefit=both");
}

async function testQueryValidation(base: string): Promise<void> {
  const companyRoutes = ["/api/company_profile", "/api/policy_match", "/api/corp_home"];
  for (const route of companyRoutes) {
    const missing = await api(base, "GET", route);
    equals(missing.status, 400, `${route} without company_id returns 400`);
    equals(missing.json.error, "company_id is required", `${route} missing company_id error message`);

    const empty = await api(base, "GET", `${route}?company_id=`);
    equals(empty.status, 400, `${route} with empty company_id returns 400`);

    const blank = await api(base, "GET", `${route}?company_id=%20%20`);
    equals(blank.status, 400, `${route} with whitespace company_id returns 400`);

    const notFound = await api(base, "GET", `${route}?company_id=missing_company`);
    equals(notFound.status, 404, `${route} with unknown company_id returns 404`);
  }

  const missingBody = await api(base, "GET", "/api/policy_body");
  equals(missingBody.status, 400, "/api/policy_body without id returns 400");
  equals(missingBody.json.error, "id is required", "/api/policy_body missing id error message");
  equals((await api(base, "GET", "/api/policy_body?id=")).status, 400, "/api/policy_body with empty id returns 400");
  equals((await api(base, "GET", "/api/policy_body?id=%20%20")).status, 400, "/api/policy_body with whitespace id returns 400");
  equals((await api(base, "GET", "/api/policy_body?id=missing_policy")).status, 404, "/api/policy_body with unknown id returns 404");
  equals((await api(base, "GET", "/api/policy_body?id=rad_hz_opc")).status, 200, "/api/policy_body with valid id returns 200");

  equals((await api(base, "GET", "/api/companies?size_band=opc")).status, 200, "/api/companies filters by size_band");
  equals((await api(base, "GET", "/api/match_board?state=%E7%AC%A6%E5%90%88")).status, 200, "/api/match_board filters by state");
}

async function testSop(base: string): Promise<void> {
  const matchId = "m_opc_hz_1";

  equals((await api(base, "POST", "/api/sop", "{")).status, 400, "POST /api/sop with malformed JSON returns 400");
  equals((await api(base, "POST", "/api/sop", "")).status, 400, "POST /api/sop with an empty body returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "bogus" }))).status, 400, "POST /api/sop with an unknown action returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ action: "next" }))).status, 400, "POST /api/sop without match_id returns 400");
  equals((await api(base, "POST", "/api/sop", "[]")).status, 400, "POST /api/sop with array body returns 400");
  equals((await api(base, "POST", "/api/sop", "null")).status, 400, "POST /api/sop with null body returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "next", operator: null }))).status, 400, "POST /api/sop with operator=null returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "next", operator: {} }))).status, 400, "POST /api/sop with operator={} returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "next", note: {} }))).status, 400, "POST /api/sop with note={} returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: "missing_match", action: "next" }))).status, 404, "POST /api/sop with an unknown match returns 404");

  const accepted = await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "accept", operator: "OP-TEST" }));
  equals(accepted.status, 200, "accept is allowed at the send step");
  equals(accepted.json.sop_step, 1, "accept advances the match to step 1");
  equals(accepted.json.sop_status, "active", "accept keeps the match active");

  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "accept" }))).status, 400, "a repeated accept returns 400");

  const advanced = await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "next" }));
  equals(advanced.status, 200, "next is allowed while active");
  equals(advanced.json.sop_step, 2, "next advances the match to step 2");

  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "accept" }))).status, 400, "accept is rejected after the send step");

  const rejected = await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "reject" }));
  equals(rejected.status, 200, "reject is allowed");
  equals(rejected.json.sop_status, "rejected", "reject terminates the match");

  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "next" }))).status, 400, "next after reject returns 400");
  equals((await api(base, "POST", "/api/sop", JSON.stringify({ match_id: matchId, action: "accept" }))).status, 400, "accept after reject returns 400");

  const company = await api(base, "GET", "/api/policy_match?company_id=corp_opc_1");
  const match = company.json.matches.find((item: any) => item.id === matchId);
  ok(match, "rejected match is still readable from the company endpoint");
  equals(match.sop_step, 2, "rejected match keeps its step");
  equals(match.sop_status, "rejected", "rejected match keeps its status");
}

async function testConfirm(base: string): Promise<void> {
  equals((await api(base, "POST", "/api/confirm", "{")).status, 400, "POST /api/confirm with malformed JSON returns 400");
  equals((await api(base, "POST", "/api/confirm", "")).status, 400, "POST /api/confirm with an empty body returns 400");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_token", action: "bogus" }))).status, 400, "POST /api/confirm with an unknown action returns 400");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ match_id: "m_opc1_token", action: "confirm" }))).status, 400, "POST /api/confirm without company_id returns 400");
  equals((await api(base, "POST", "/api/confirm", "[]")).status, 400, "POST /api/confirm with array body returns 400");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_token", action: "confirm", operator: null }))).status, 400, "POST /api/confirm with operator=null returns 400");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_token", action: "confirm", operator: {} }))).status, 400, "POST /api/confirm with operator={} returns 400");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_token", action: "confirm", note: {} }))).status, 400, "POST /api/confirm with note={} returns 400");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ company_id: "corp_opc_1", match_id: "missing_match", action: "confirm" }))).status, 404, "POST /api/confirm with an unknown match returns 404");
  equals((await api(base, "POST", "/api/confirm", JSON.stringify({ company_id: "corp_opc_2", match_id: "m_opc1_token", action: "confirm" }))).status, 400, "POST /api/confirm rejects a mismatched company_id");

  const excluded = await api(base, "POST", "/api/confirm", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "m_opc_tax_1",
    action: "reject",
    operator: "OP-TEST"
  }));
  equals(excluded.status, 200, "reject marks a match as excluded");
  equals(excluded.json.state, "排除", "reject stores the excluded state");
  equals(excluded.json.draft, null, "reject does not create a draft");

  const blocked = await api(base, "POST", "/api/confirm", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "m_opc_tax_1",
    action: "confirm",
    operator: "OP-TEST"
  }));
  equals(blocked.status, 400, "confirm on an excluded match returns 400");
  equals(blocked.json.draft, null, "confirm on an excluded match keeps draft=null");

  const company = await api(base, "GET", "/api/policy_match?company_id=corp_opc_1");
  const excludedMatch = company.json.matches.find((item: any) => item.id === "m_opc_tax_1");
  ok(excludedMatch, "excluded match is still readable");
  equals(excludedMatch.state, "排除", "excluded match state is unchanged");
  equals(excludedMatch.draft, null, "excluded match has no outbound draft");

  const confirmed = await api(base, "POST", "/api/confirm", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "m_opc1_token",
    action: "confirm",
    operator: "OP-TEST"
  }));
  equals(confirmed.status, 200, "confirm succeeds for a non-excluded match");
  equals(confirmed.json.state, "符合", "confirm stores the matched state");
  ok(typeof confirmed.json.draft === "string" && confirmed.json.draft.length > 0, "confirm creates an outbound draft only after confirmation");

  const afterConfirm = await api(base, "GET", "/api/policy_match?company_id=corp_opc_1");
  const tokenAfterConfirm = afterConfirm.json.matches.find((item: any) => item.id === "m_opc1_token");
  ok(tokenAfterConfirm, "confirmed match is readable after confirmation");
  ok(typeof tokenAfterConfirm.draft === "string" && tokenAfterConfirm.draft.length > 0, "confirmed match stores its draft");

  const rejectedConfirmed = await api(base, "POST", "/api/confirm", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "m_opc1_token",
    action: "reject",
    operator: "OP-TEST"
  }));
  equals(rejectedConfirmed.status, 200, "reject accepts a previously confirmed match");
  equals(rejectedConfirmed.json.state, "排除", "reject transitions a confirmed match to excluded");
  equals(rejectedConfirmed.json.draft, null, "reject clears the historical draft in the response");

  const afterReject = await api(base, "GET", "/api/policy_match?company_id=corp_opc_1");
  const tokenAfterReject = afterReject.json.matches.find((item: any) => item.id === "m_opc1_token");
  ok(tokenAfterReject, "rejected confirmed match is still readable");
  equals(tokenAfterReject.draft, null, "reject clears the historical draft in storage");
}

async function testAuxiliaryMutations(base: string): Promise<void> {
  const oversizedBody = "x".repeat(1024 * 1024 + 1);
  equals((await api(base, "POST", "/api/sop", oversizedBody)).status, 413, "POST /api/sop with a body over 1 MiB returns 413");

  const reminder = await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1" }));
  equals(reminder.status, 200, "POST /api/remind accepts a valid company_id");
  equals(reminder.json.recorded, true, "POST /api/remind records the reminder");

  equals((await api(base, "POST", "/api/remind", "[]")).status, 400, "POST /api/remind with array body returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ channel: "sms" }))).status, 400, "POST /api/remind without company_id returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "missing_company", channel: "sms" }))).status, 404, "POST /api/remind with unknown company_id returns 404");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "" }))).status, 400, "POST /api/remind with an empty channel returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "wechat" }))).status, 400, "POST /api/remind with unsupported channel returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "sms", operator: null }))).status, 400, "POST /api/remind with operator=null returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "sms", operator: {} }))).status, 400, "POST /api/remind with operator={} returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "sms", note: {} }))).status, 400, "POST /api/remind with note={} returns 400");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "sms" }))).status, 200, "POST /api/remind accepts sms channel");
  equals((await api(base, "POST", "/api/remind", JSON.stringify({ company_id: "corp_opc_1", channel: "call" }))).status, 200, "POST /api/remind accepts call channel");

  equals((await api(base, "POST", "/api/review", "[]")).status, 400, "POST /api/review with array body returns 400");
  equals((await api(base, "POST", "/api/review", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_clinic", action: "reject", operator: null }))).status, 400, "POST /api/review with operator=null returns 400");
  equals((await api(base, "POST", "/api/review", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_clinic", action: "reject", operator: {} }))).status, 400, "POST /api/review with operator={} returns 400");
  equals((await api(base, "POST", "/api/review", JSON.stringify({ company_id: "corp_opc_1", match_id: "m_opc1_clinic", action: "reject", note: {} }))).status, 400, "POST /api/review with note={} returns 400");

  const submitted = await api(base, "POST", "/api/review", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "test_match_test_policy_enterprise_only",
    action: "submit"
  }));
  equals(submitted.status, 200, "POST /api/review accepts submit action from frontend");
  equals(submitted.json.state, "待审核", "POST /api/review submit transitions to 待审核");
  equals(submitted.json.draft, null, "POST /api/review submit does not create a draft");

  const returned = await api(base, "POST", "/api/review", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "test_match_test_policy_enterprise_only",
    action: "return"
  }));
  equals(returned.status, 200, "POST /api/review accepts return action from frontend");
  equals(returned.json.state, "待检验", "POST /api/review return transitions to 待检验");
  equals(returned.json.draft, null, "POST /api/review return clears any draft");

  const review = await api(base, "POST", "/api/review", JSON.stringify({
    company_id: "corp_opc_1",
    match_id: "m_opc1_clinic",
    action: "reject",
    operator: "OP-TEST"
  }));
  equals(review.status, 200, "POST /api/review records a decision");
  equals(review.json.state, "排除", "POST /api/review applies the decision");
  equals(review.json.draft, null, "POST /api/review reject clears the draft");
}

async function testServices(conn: DatabaseConnection): Promise<void> {
  const { PolicyRepository } = await import("./repositories/policyRepository");
  const { CompanyRepository } = await import("./repositories/companyRepository");
  const { MatchRepository } = await import("./repositories/matchRepository");
  const { AuditRepository } = await import("./repositories/auditRepository");
  const { DashboardService } = await import("./services/dashboardService");
  const { RadarService } = await import("./services/radarService");
  const { MatchingEngine } = await import("./services/matchingEngine");

  const policyRepo = new PolicyRepository(conn);
  const companyRepo = new CompanyRepository(conn);
  const matchRepo = new MatchRepository(conn);
  const auditRepo = new AuditRepository(conn);

  ok(policyRepo.countTotal() >= 48, "PolicyRepository returns the seeded policy inventory");
  equals(companyRepo.countTotal(), 7, "CompanyRepository returns the seven demo companies");

  const company = companyRepo.findById("corp_opc_1");
  ok(company, "CompanyRepository finds corp_opc_1");
  equals(company!.code, "企业甲", "CompanyRepository preserves the demo company code");
  ok(matchRepo.findByCompanyId("corp_opc_1").length >= 7, "MatchRepository returns matches for corp_opc_1");

  ok(auditRepo.getRecentSopLogs(10).length > 0, "SOP transitions are written to the audit log");
  ok(auditRepo.getRecentConfirmLogs(10).length > 0, "confirm mutations are written to the audit log");

  const dashboard = DashboardService.getDashboardData();
  equals(dashboard.total_companies, 7, "DashboardService reports seven companies");
  ok(dashboard.total_policies >= 48, "DashboardService reports the policy inventory");

  const radar = RadarService.getRadarPolicies({ channel: "政府政策" });
  ok(radar.items.length > 0, "RadarService returns government policies");

  const engine = new MatchingEngine();
  const empty = engine.getMatchesForRadar("test_policy_park_only", "enterprise");
  ok(empty !== null && empty.items.length === 0, "MatchingEngine applies the benefit filter");
}

async function main(): Promise<void> {
  console.log("AlphaFDE Studio backend test suite");
  console.log(`Temporary database: ${dbPath}`);

  let server: Server | null = null;
  let conn: DatabaseConnection | null = null;
  let sqlite: { close(): void } | null = null;

  try {
    const connectionModule = await import("./db/connection");
    const sqliteModule = await import("./db/sqlite");
    sqlite = sqliteModule.dbManager;
    conn = connectionModule.DatabaseConnection.getInstance();

    const serverModule = await import("./server");
    server = serverModule.default;

    if (!server.listening) {
      await new Promise<void>((resolve, reject) => {
        server!.once("listening", () => resolve());
        server!.once("error", reject);
      });
    }

    const address = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    console.log(`HTTP server: ${base}`);

    await seedBenefitFixtures(conn);
    await testStaticAndSecurity(base);
    await testPolicyMatchFor(base);
    await testQueryValidation(base);
    await testSop(base);
    await testConfirm(base);
    await testAuxiliaryMutations(base);
    await testServices(conn);

    console.log(`\nALL ${passed} CHECKS PASSED`);
  } finally {
    if (server) {
      await new Promise<void>(resolve => {
        server!.close(() => resolve());
        server!.closeAllConnections();
      });
    }
    if (sqlite) sqlite.close();
    if (conn) conn.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error("TEST SUITE FAILED:", error instanceof Error ? error.message : error);
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors; the original failure is more useful.
  }
  process.exit(1);
});
