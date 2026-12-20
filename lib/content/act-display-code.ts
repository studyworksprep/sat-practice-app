/** Prefer the stable ACT bank code, keeping legacy source IDs as a fallback. */
export function actDisplayCode(row: {
  display_code?: string | null;
  external_id?: string | null;
} | null | undefined): string | null {
  return row?.display_code?.trim() || row?.external_id?.trim() || null;
}
