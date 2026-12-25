export const requestCompleteSort = (
  hasMore: boolean,
  isLoading: boolean,
  loadAllRemaining: () => Promise<void>,
  pendingRef: { current: boolean }
): void => {
  if (!hasMore) {
    pendingRef.current = false;
    return;
  }
  if (isLoading) {
    pendingRef.current = true;
    return;
  }
  pendingRef.current = false;
  void loadAllRemaining();
};
