export const requestCompleteSort = (
  hasMore: boolean,
  isLoading: boolean,
  loadAllRemaining: () => Promise<void>,
  pendingRef: { current: boolean }
): void => {
  if (isLoading) {
    pendingRef.current = true;
    return;
  }
  if (!hasMore) {
    pendingRef.current = false;
    return;
  }
  pendingRef.current = false;
  void loadAllRemaining();
};
