/**
 * AlphaFDE Studio — Shared HTTP request validation helpers
 */
import { HttpError } from "./httpError";

/** Ensure the parsed JSON body is a non-null, non-array object. */
export function assertJsonObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Request body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

/** Validate an optional operator field, defaulting to OP-01 when omitted or blank. */
export function parseOperator(value: unknown): string {
  if (value === undefined) return "OP-01";
  if (typeof value !== "string") {
    throw new HttpError(400, "operator must be a string");
  }
  return value.trim() || "OP-01";
}

/** Validate an optional note field; null/undefined map to undefined, non-strings fail with 400. */
export function parseOptionalNote(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new HttpError(400, "note must be a string");
  }
  return value;
}

/** Require a non-empty trimmed string field from a request payload or query. */
export function requireNonEmptyString(value: unknown, fieldName: string): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) {
    throw new HttpError(400, `${fieldName} is required`);
  }
  return trimmed;
}

/** Return the value only when it is a string, ignoring arrays or non-string objects. */
export function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
