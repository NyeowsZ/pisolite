import { NextResponse } from "next/server";
import { ZodError } from "zod";
import {
  API_ERROR_CODES,
  API_ERROR_HTTP_STATUS,
  type ApiErrorCode,
  type ApiErrorEnvelope,
} from "@pisolite/shared";

export class AppError extends Error {
  public readonly code: ApiErrorCode;
  public readonly status: number;
  public readonly meta?: Record<string, unknown>;

  constructor(
    code: ApiErrorCode,
    message: string,
    meta?: Record<string, unknown>,
    status?: number,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status ?? API_ERROR_HTTP_STATUS[code];
    this.meta = meta;
  }
}

export function jsonOk<T>(data: T, status = 200) {
  return NextResponse.json(data, { status });
}

export function jsonError(
  code: ApiErrorCode,
  message: string,
  meta?: Record<string, unknown>,
  status?: number,
) {
  const body: ApiErrorEnvelope = {
    error: {
      code,
      message,
      ...(meta ? { meta } : {}),
    },
  };
  return NextResponse.json(body, { status: status ?? API_ERROR_HTTP_STATUS[code] });
}

export function handleRouteError(err: unknown) {
  if (err instanceof AppError) {
    return jsonError(err.code, err.message, err.meta, err.status);
  }
  if (err instanceof ZodError) {
    return jsonError(
      API_ERROR_CODES.VALIDATION_ERROR,
      err.issues[0]?.message ?? "Invalid request payload",
      { issues: err.issues },
      400,
    );
  }
  console.error("[api] Unhandled error:", err);
  return jsonError(
    API_ERROR_CODES.INTERNAL_ERROR,
    "Internal server error",
    undefined,
    500,
  );
}
