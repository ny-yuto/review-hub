import { createApp } from "./app";
import type { Bindings } from "./env";
import { purgeExpired, retentionDays } from "./services";

const app = createApp();

export default {
  fetch: app.fetch,

  /** Cron Trigger（1日1回）。保持期間を過ぎたバッチと、その画像を削除する。 */
  async scheduled(_controller: ScheduledController, env: Bindings): Promise<void> {
    const days = retentionDays(env.RETENTION_DAYS);
    const result = await purgeExpired(env.DB, env.IMAGES, days);
    console.log(
      `保持期間（${days}日）を過ぎたバッチを ${result.batches} 件、画像を ${result.images} 枚削除しました`,
    );
  },
} satisfies ExportedHandler<Bindings>;
