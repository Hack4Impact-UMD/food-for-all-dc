import { useEffect } from "react";

export const useCompleteSort = (
  userSorted: boolean,
  hasMore: boolean,
  isLoading: boolean,
  error: unknown,
  loadAllRemaining: () => Promise<void>
): void => {
  useEffect(() => {
    if (userSorted && hasMore && !isLoading && !error) {
      void loadAllRemaining();
    }
  }, [userSorted, hasMore, isLoading, error, loadAllRemaining]);
};
