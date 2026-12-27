export type RewardedAdResult = "rewarded" | "dismissed" | "failed";

export interface RewardedAdAdapter {
  isAvailable(): boolean;
  show(): Promise<RewardedAdResult>;
}

/**
 * Production-заглушка: в 1.1.0 рекламный SDK не подключён (см. DECISIONS.md),
 * поэтому вознаграждаемая реклама недоступна, а кнопка в панели Pro скрыта.
 */
export const productionRewardedAds: RewardedAdAdapter = {
  isAvailable: () => false,
  show: async () => "failed",
};

/** Мок для DEV/тестов: позволяет выбрать исход показа. */
export function createMockRewardedAds(result: RewardedAdResult = "rewarded"): RewardedAdAdapter {
  return {
    isAvailable: () => true,
    show: async () => result,
  };
}
