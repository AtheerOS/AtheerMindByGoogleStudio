import type { EconomicEvent, NewsGuardStatus } from './types.ts';

/**
 * Monitors scheduled macroeconomic releases and recurring EIA Crude Oil Inventories
 * release blackouts (Wednesdays 15:30 UTC -30m/+20m window) to protect USOIL Ping-Pong
 * and automated strategies from news slippage spikes.
 */
export class NewsSentinel {
  public checkNewsGuard(params: {
    epic: string;
    economicCalendar: EconomicEvent[];
    now?: Date;
    blackoutBeforeMinutes?: number;
    blackoutAfterMinutes?: number;
  }): NewsGuardStatus {
    const now = params.now ?? new Date();
    const nowMs = now.getTime();
    const beforeMin = params.blackoutBeforeMinutes ?? 30;
    const afterMin = params.blackoutAfterMinutes ?? 20;
    const upperEpic = params.epic.toUpperCase();

    // 1. Check scheduled HIGH-impact calendar events affecting this instrument
    let nextEventTitle: string | null = null;
    let minPositiveMinutes: number | null = null;

    for (const ev of params.economicCalendar) {
      if (ev.impact !== 'HIGH') continue;
      const evMs = Date.parse(ev.scheduledAt);
      if (!Number.isFinite(evMs)) continue;

      const affectsEpic =
        ev.affectedEpics.some((e) => e.toUpperCase() === upperEpic) ||
        upperEpic.includes(ev.currency.toUpperCase()) ||
        (ev.currency.toUpperCase() === 'USD' &&
          (upperEpic.includes('OIL') || upperEpic.includes('GOLD') || upperEpic.includes('US')));

      if (!affectsEpic) continue;

      const diffMinutes = (evMs - nowMs) / 60_000;
      if (diffMinutes >= -afterMin && diffMinutes <= beforeMin) {
        return {
          isBlocked: true,
          reason: `High-impact news blackout active: ${ev.title} (${ev.currency})`,
          nextEventTitle: ev.title,
          minutesToEvent: Math.round(diffMinutes),
        };
      }
      if (diffMinutes > 0 && (minPositiveMinutes === null || diffMinutes < minPositiveMinutes)) {
        minPositiveMinutes = Math.round(diffMinutes);
        nextEventTitle = ev.title;
      }
    }

    // 2. Check recurring EIA Crude Oil Inventories window on Wednesdays (15:30 UTC)
    const isOil =
      upperEpic.includes('OIL') || upperEpic.includes('USOIL') || upperEpic.includes('WTI');
    if (isOil && now.getUTCDay() === 3) {
      const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
      const eiaMinutesUtc = 15 * 60 + 30; // 15:30 UTC
      const diffFromEia = eiaMinutesUtc - utcMinutes;
      if (diffFromEia >= -afterMin && diffFromEia <= beforeMin) {
        return {
          isBlocked: true,
          reason:
            'Oil news blackout active: EIA Crude Oil Inventories release window (Wednesday 15:30 UTC -30m/+20m).',
          nextEventTitle: 'EIA Crude Oil Inventories',
          minutesToEvent: Math.round(diffFromEia),
        };
      }
      if (diffFromEia > 0 && (minPositiveMinutes === null || diffFromEia < minPositiveMinutes)) {
        minPositiveMinutes = Math.round(diffFromEia);
        nextEventTitle = 'EIA Crude Oil Inventories';
      }
    }

    return {
      isBlocked: false,
      reason: null,
      nextEventTitle,
      minutesToEvent: minPositiveMinutes,
    };
  }
}
