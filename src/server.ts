/**
 * AlphaFDE Studio — Production TypeScript HTTP Server
 */
import * as http from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";
import * as url from "node:url";

import { PolicyRepository } from "./repositories/policyRepository";
import { CompanyRepository } from "./repositories/companyRepository";
import { MatchRepository } from "./repositories/matchRepository";
import { AuditRepository } from "./repositories/auditRepository";
import { RadarService } from "./services/radarService";
import { MatchService } from "./services/matchService";
import { DashboardService } from "./services/dashboardService";
import { SopStateMachine } from "./services/sopStateMachine";
import { MatchingEngine } from "./services/matchingEngine";
import { HttpError } from "./httpError";
import {
  assertJsonObject,
  optionalString,
  parseOperator,
  parseOptionalNote,
  requireNonEmptyString
} from "./requestValidation";

const REMIND_CHANNELS = new Set(["sms", "call"]);

const ROOT = path.resolve(__dirname, "../");
const PORT = parseInt(process.env.PORT || "8766", 10);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY_BYTES = 1024 * 1024;

const policyRepo = new PolicyRepository();
const companyRepo = new CompanyRepository();
const matchRepo = new MatchRepository();
const auditRepo = new AuditRepository();
const sopMachine = new SopStateMachine();
const matchingEngine = new MatchingEngine();

function setCorsHeaders(res: http.ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Studio-Token");
}

function sendJson(res: http.ServerResponse, statusCode: number, data: any): void {
  setCorsHeaders(res);
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data, null, 2));
}

function sendFile(res: http.ServerResponse, filePath: string, contentType: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
    } else {
      res.end();
    }
  });
  stream.on("open", () => {
    setCorsHeaders(res);
    res.writeHead(200, { "Content-Type": contentType });
    stream.pipe(res);
  });
}

function parseJsonBody<T = any>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    let body = "";
    let receivedBytes = 0;
    let settled = false;

    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    req.on("data", chunk => {
      if (settled) return;
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_BODY_BYTES) {
        fail(new HttpError(413, "Request body too large"));
        return;
      }
      body += chunk.toString();
    });
    req.on("end", () => {
      if (settled) return;
      try {
        const parsed = body ? JSON.parse(body) : ({} as T);
        settled = true;
        resolve(parsed);
      } catch {
        fail(new HttpError(400, "Invalid JSON body"));
      }
    });
    req.on("error", fail);
  });
}

const server = http.createServer(async (req, res) => {
  const rawPath = (req.url || "/").split("?")[0];
  // Reject literal, fully encoded and half-encoded traversal before URL normalization.
  if (/(?:\.|%2e){2}/i.test(rawPath)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let parsedUrl: URL;
  let pathname: string;
  try {
    parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    pathname = decodeURIComponent(parsedUrl.pathname);
  } catch {
    return sendJson(res, 400, { error: "Malformed URL" });
  }
  const query = Object.fromEntries(parsedUrl.searchParams.entries());
  const method = req.method?.toUpperCase() || "GET";

  if (method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    // 1. Static Files
    if (pathname === "/" || pathname === "/index.html") {
      return sendFile(res, path.join(ROOT, "index.html"), "text/html; charset=utf-8");
    }
    if (pathname === "/static_db.js") {
      return sendFile(res, path.join(ROOT, "static_db.js"), "application/javascript; charset=utf-8");
    }
    if (pathname === "/static_db.json") {
      return sendFile(res, path.join(ROOT, "static_db.json"), "application/json; charset=utf-8");
    }
    if (pathname === "/alpha_db.js") {
      return sendFile(res, path.join(ROOT, "alpha_db.js"), "application/javascript; charset=utf-8");
    }
    if (pathname === "/README.md") {
      return sendFile(res, path.join(ROOT, "README.md"), "text/markdown; charset=utf-8");
    }
    if (pathname === "/LICENSE") {
      return sendFile(res, path.join(ROOT, "LICENSE"), "text/plain; charset=utf-8");
    }

    if (pathname.startsWith("/screenshots/") || pathname.startsWith("/logos/")) {
      const isScreenshots = pathname.startsWith("/screenshots/");
      const subPath = isScreenshots ? pathname.slice(13) : pathname.slice(7);
      const targetDir = isScreenshots ? "screenshots" : "logos";
      const targetRoot = path.resolve(ROOT, targetDir);

      // A bare directory request is not a file; sendFile returns 404 for it.
      if (subPath === "") {
        return sendFile(res, targetRoot, "application/octet-stream");
      }

      const fullPath = path.resolve(targetRoot, subPath);

      // Reject path traversal: the resolved file must stay inside the asset root.
      if (!fullPath.startsWith(targetRoot + path.sep)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }

      const ext = path.extname(fullPath).toLowerCase();
      const mimeTypes: Record<string, string> = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".ico": "image/x-icon"
      };
      return sendFile(res, fullPath, mimeTypes[ext] || "application/octet-stream");
    }

    // 2. API Endpoints
    if (pathname === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        name: "云谷企服雷达智能匹配系统",
        product: "云谷企服雷达智能匹配系统",
        engine: "TypeScript Node.js SQLite Engine",
        host: HOST,
        port: PORT,
        records: {
          policies: policyRepo.countTotal(),
          companies: companyRepo.countTotal(),
          matches: matchRepo.findAll().length
        }
      });
    }

    if (pathname === "/api/dashboard") {
      return sendJson(res, 200, DashboardService.getDashboardData());
    }

    if (pathname === "/api/policy_radar") {
      const resp = RadarService.getRadarPolicies({
        channel: optionalString(query.channel),
        benefit: optionalString(query.benefit),
        include_expired: optionalString(query.include_expired)
      });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/company_profile") {
      const cid = requireNonEmptyString(query.company_id, "company_id");
      const resp = matchingEngine.getCompanyProfile(cid);
      if (!resp) return sendJson(res, 404, { error: "Company not found" });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/policy_match") {
      const cid = requireNonEmptyString(query.company_id, "company_id");
      const resp = matchingEngine.getMatchesForCompany(cid);
      if (!resp) return sendJson(res, 404, { error: "Company not found" });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/policy_match_for") {
      const rid = requireNonEmptyString(query.radar_id, "radar_id");
      const resp = matchingEngine.getMatchesForRadar(rid, optionalString(query.benefit));
      if (!resp) return sendJson(res, 404, { error: "Radar item not found" });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/companies") {
      const resp = MatchService.getCompanies({
        size_band: optionalString(query.size_band),
        direction: optionalString(query.direction)
      });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/corp_home") {
      const cid = requireNonEmptyString(query.company_id, "company_id");
      const resp = matchingEngine.getCorpHome(cid);
      if (!resp) return sendJson(res, 404, { error: "Company not found" });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/match_board") {
      const resp = MatchService.getMatchBoard({
        state: optionalString(query.state),
        benefit: optionalString(query.benefit)
      });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/policy_body") {
      const rid = requireNonEmptyString(query.id, "id");
      const resp = RadarService.getPolicyBody(rid);
      if (!resp) return sendJson(res, 404, { error: "Policy not found" });
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/media_hotspots" || pathname === "/api/media_hot") {
      return sendJson(res, 200, {
        meta: { product: "云谷企服雷达", source: "Allnet / TikHub" },
        items: [
          { title: "2026 浙江省数字经济创新提质一号工程深入推进", source: "浙江经信", time: "今日" },
          { title: "西湖区发放首批普惠算力券，最高支持 30 万元", source: "西湖科技", time: "昨日" },
          { title: "一人公司（OPC）扶持创新载体落地首批试点名单发布", source: "创投观察", time: "近 3 天" }
        ]
      });
    }

    // Mutations (POST)
    if (pathname === "/api/sop" && method === "POST") {
      const body = await parseJsonBody(req);
      const resp = sopMachine.transition(body);
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/confirm" && method === "POST") {
      const body = await parseJsonBody(req);
      const resp = matchingEngine.confirmMatch(body);
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/review" && method === "POST") {
      const body = await parseJsonBody(req);
      const resp = matchingEngine.reviewMatch(body);
      return sendJson(res, 200, resp);
    }

    if (pathname === "/api/remind" && method === "POST") {
      const body = assertJsonObject(await parseJsonBody<unknown>(req));
      const companyId = requireNonEmptyString(body.company_id, "company_id");

      let channel = "sms";
      if (body.channel !== undefined) {
        if (typeof body.channel !== "string" || !body.channel.trim()) {
          throw new HttpError(400, "channel must be a non-empty string");
        }
        channel = body.channel.trim();
        if (!REMIND_CHANNELS.has(channel)) {
          throw new HttpError(400, `Unsupported remind channel: ${channel}`);
        }
      }

      const operator = parseOperator(body.operator);
      const note = parseOptionalNote(body.note);

      if (!companyRepo.findById(companyId)) {
        throw new HttpError(404, "Company not found");
      }

      auditRepo.recordRemind(companyId, channel, operator, note);
      return sendJson(res, 200, { ok: true, notice: "演示通道 · 不发公网", recorded: true });
    }

    // Fallback 404
    sendJson(res, 404, { error: `Endpoint not found: ${pathname}` });
  } catch (err: any) {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof HttpError) {
      return sendJson(res, err.status, { error: err.message, ...(err.details || {}) });
    }
    console.error("[ServerError]", err);
    sendJson(res, 500, { error: err.message || "Internal Server Error" });
  }
});

server.listen(PORT, HOST, () => {
  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : PORT;
  console.log(`[TypeScript] 云谷企服雷达智能匹配系统 监听 http://${HOST}:${actualPort}/`);
  console.log(`   本地地址: http://127.0.0.1:${actualPort}/`);
});

export default server;
