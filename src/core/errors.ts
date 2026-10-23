/** Человеческое сообщение из любого брошенного значения. */
export function errMsg(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/** HTTP-статус из ошибки SDK (или undefined, если его там нет). */
export function httpStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const record = error as { status?: unknown; response?: { status?: unknown } };
  const status = typeof record.status === "number" ? record.status : record.response?.status;
  return typeof status === "number" ? status : undefined;
}
