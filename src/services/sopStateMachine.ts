/**
 * AlphaFDE Studio — SOP State Machine Engine
 */
import { MatchRepository } from "../repositories/matchRepository";
import { AuditRepository } from "../repositories/auditRepository";
import { DatabaseConnection } from "../db/connection";
import { SopStatus, SopStepDef } from "../types/schema";
import { SopMutationRequest, SopMutationResponse } from "../types/api";
import { HttpError } from "../httpError";
import {
  assertJsonObject,
  parseOperator,
  parseOptionalNote,
  requireNonEmptyString
} from "../requestValidation";

export const SOP_STEPS: SopStepDef[] = [
  { id: "send", label: "发送", index: 0 },
  { id: "accept", label: "企业接受", index: 1 },
  { id: "apply", label: "申请提交", index: 2 },
  { id: "processing", label: "办理中", index: 3 },
  { id: "passed", label: "已通过", index: 4 }
];

export const SOP_PRIMARY_ACTIONS = [
  "发送",
  "标记企业已接受",
  "标记已申请",
  "标记办理中",
  "标记已通过"
];

export class SopStateMachine {
  private matchRepo: MatchRepository;
  private auditRepo: AuditRepository;
  private conn: DatabaseConnection;

  constructor() {
    this.conn = DatabaseConnection.getInstance();
    this.matchRepo = new MatchRepository(this.conn);
    this.auditRepo = new AuditRepository(this.conn);
  }

  public transition(req: SopMutationRequest): SopMutationResponse {
    const body = assertJsonObject(req);

    const action = body.action;
    if (action !== "next" && action !== "accept" && action !== "reject" && action !== "reset") {
      throw new HttpError(400, `Unsupported SOP action: ${String(action)}`);
    }
    const matchId = requireNonEmptyString(body.match_id, "match_id");
    const operator = parseOperator(body.operator);
    const note = parseOptionalNote(body.note);

    const match = this.matchRepo.findById(matchId);
    if (!match) {
      throw new HttpError(404, `Match not found for id: ${matchId}`);
    }

    let currentStep = match.sop_step;
    let nextStep = currentStep;
    let nextStatus: SopStatus = match.sop_status;

    switch (action) {
      case "next":
        if (match.sop_status === "rejected") {
          throw new HttpError(400, "Cannot advance a rejected match");
        }
        if (currentStep < 4) {
          nextStep = currentStep + 1;
        }
        if (nextStep === 4) {
          nextStatus = "passed";
        }
        break;

      case "accept":
        if (match.sop_status === "rejected") {
          throw new HttpError(400, "Cannot accept a rejected match");
        }
        // Only valid if currently at the initial 'send' step.
        if (currentStep !== 0) {
          throw new HttpError(400, "accept is only allowed at the send step");
        }
        nextStep = 1;
        nextStatus = "active";
        break;

      case "reject":
        nextStatus = "rejected";
        break;

      case "reset":
        nextStep = Math.max(0, currentStep - 1);
        nextStatus = "active";
        break;
    }

    const primaryAction = SOP_PRIMARY_ACTIONS[nextStep] || "标记已通过";

    // Run update in transaction
    this.conn.transaction(() => {
      this.matchRepo.updateSop(matchId, nextStep, nextStatus, primaryAction);
      this.auditRepo.recordSopAction(
        matchId,
        action,
        operator,
        currentStep,
        nextStep,
        match.company_id,
        note
      );
    });

    return {
      ok: true,
      match_id: matchId,
      current: nextStep,
      sop_step: nextStep,
      sop_status: nextStatus,
      primary_action: primaryAction
    };
  }
}
