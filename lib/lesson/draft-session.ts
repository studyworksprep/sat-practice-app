// Snapshot owned by one open editor. Never adopt a new version just
// because another Server Component render refreshed the page props.
// Only a successful mutation made against this snapshot can advance it.
type FormAction = (prev: unknown, fd: FormData) => Promise<unknown>;

export function createDraftSession(updatedAt: string, blockCount: number) {
  return function protect(action: FormAction, confirmClear?: () => Promise<boolean>): FormAction {
    return async (prev, fd) => {
      const expected = updatedAt;
      fd.set('expected_updated_at', expected);
      if (confirmClear) {
        fd.delete('confirm_clear');
        if (blockCount > 0 && fd.get('blocks') === '[]') {
          if (!await confirmClear()) return { ok: false, error: 'Removal canceled. Your saved blocks are unchanged.' };
          fd.set('confirm_clear', 'yes');
        }
      }
      const result = await action(prev, fd) as {
        ok?: boolean;
        data?: { updatedAt?: string; blockCount?: number };
      } | null;
      if (result?.ok && result.data?.updatedAt && expected === updatedAt) {
        updatedAt = result.data.updatedAt;
        if (typeof result.data.blockCount === 'number') blockCount = result.data.blockCount;
      }
      return result;
    };
  };
}

export function hasCompleteDraftBlocks(
  blocks: unknown, count: number | null | undefined,
): boolean {
  return Array.isArray(blocks) && blocks.length === count;
}
