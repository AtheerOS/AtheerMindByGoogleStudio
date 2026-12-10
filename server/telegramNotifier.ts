import type { BrokerEnvironment, CoPilotProposal } from './types.ts';

export interface TelegramCommandHandlers {
  getStatusSummary: () => string;
  pauseAllAutomation: (actor: string) => Promise<string>;
  flattenAllPositions: (actor: string) => Promise<string>;
  topUpDemoAccount: (amount: number, actor: string) => Promise<string>;
  resolveCoPilotProposal: (
    proposalId: string,
    decision: 'APPROVE' | 'HALF' | 'DISMISS',
    actor: string
  ) => Promise<string>;
}

/**
 * Non-blocking server-side English Telegram Bot Gateway & Supervisory Command Handler.
 * Credentials are read strictly from server environment variables and never exposed to the client.
 */
export class TelegramNotifier {
  private readonly botToken: string;
  private readonly chatId: string;
  public lastSentAt: string | null = null;
  public lastCommandAt: string | null = null;
  public lastCommandText: string | null = null;
  private handlers: TelegramCommandHandlers | null = null;

  constructor(botToken?: string, chatId?: string) {
    this.botToken = (botToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
    this.chatId = (chatId ?? process.env.TELEGRAM_CHAT_ID ?? '').trim();
  }

  public registerCommandHandlers(handlers: TelegramCommandHandlers): void {
    this.handlers = handlers;
  }

  public isEnabled(): boolean {
    return this.botToken.length > 0 && this.chatId.length > 0;
  }

  public getStatus() {
    return {
      enabled: this.isEnabled(),
      lastSentAt: this.lastSentAt,
      lastCommandAt: this.lastCommandAt,
      lastCommandText: this.lastCommandText,
    };
  }

  public async sendMessage(
    text: string,
    replyMarkup?: {
      inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
    }
  ): Promise<{ ok: boolean; messageId?: number | null }> {
    if (!this.isEnabled()) return { ok: false, messageId: null };
    const url = `https://api.telegram.org/bot${encodeURIComponent(this.botToken)}/sendMessage`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: this.chatId,
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) return { ok: false, messageId: null };
      this.lastSentAt = new Date().toISOString();
      const body = (await res.json().catch(() => null)) as {
        result?: { message_id?: number };
      } | null;
      return { ok: true, messageId: body?.result?.message_id ?? null };
    } catch {
      return { ok: false, messageId: null };
    }
  }

  public async notifyTradeOpened(params: {
    symbol: string;
    direction: string;
    entryPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    size: number;
    isFlip?: boolean;
    environment?: BrokerEnvironment;
    rationale?: string;
  }): Promise<void> {
    const label = params.isFlip ? 'ATOMIC FLIP EXECUTED' : 'POSITION OPENED';
    const envTag = params.environment ? ` [${params.environment}]` : '';
    const msg = [
      `<b>ATHEER PRO${envTag} — ${label}</b>`,
      `<b>Symbol:</b> <code>${params.symbol}</code>`,
      `<b>Side:</b> <b>${params.direction}</b> · <b>Size:</b> <code>${params.size}</code>`,
      `<b>Entry:</b> <code>${params.entryPrice}</code>`,
      `<b>Stop Loss:</b> <code>${params.stopLoss ?? 'N/A'}</code> · <b>Take Profit:</b> <code>${params.takeProfit ?? 'N/A'}</code>`,
      params.rationale ? `<b>Thesis:</b> ${params.rationale}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    await this.sendMessage(msg);
  }

  public async notifyBreakEven(symbol: string, newSl: number, currentPips: number): Promise<void> {
    const msg = [
      `<b>ATHEER PRO — BREAK-EVEN SECURED</b>`,
      `<b>Symbol:</b> <code>${symbol}</code> · <b>Open Gain:</b> <b>+${currentPips.toFixed(1)} Pips</b>`,
      `<b>Protected Stop:</b> <code>${newSl}</code> (Entry + Spread)`,
    ].join('\n');
    await this.sendMessage(msg);
  }

  public async notifyTradeClosed(
    symbol: string,
    pipsEarned: number,
    totalDailyPips: number,
    reason: string
  ): Promise<void> {
    const sign = pipsEarned >= 0 ? '+' : '';
    const dailySign = totalDailyPips >= 0 ? '+' : '';
    const outcome = pipsEarned >= 0 ? 'PROFIT CLOSED' : 'STOP CLOSED';
    const msg = [
      `<b>ATHEER PRO — ${outcome} (${symbol})</b>`,
      `<b>Trade Result:</b> <b>${sign}${pipsEarned.toFixed(1)} Pips</b>`,
      `<b>Daily Session Total:</b> <b>${dailySign}${totalDailyPips.toFixed(1)} Pips</b>`,
      `<b>Trigger:</b> ${reason}`,
    ].join('\n');
    await this.sendMessage(msg);
  }

  public async notifyRiskBreaker(title: string, detail: string): Promise<void> {
    const msg = [
      `<b>CRITICAL RISKWARDEN ALERT — ${title}</b>`,
      detail,
      `<i>Commands: /status · /pause_all · /flatten</i>`,
    ].join('\n');
    await this.sendMessage(msg);
  }

  public async notifyCoPilotProposal(proposal: CoPilotProposal): Promise<number | null> {
    const msg = [
      `<b>CO-PILOT PROPOSAL [${proposal.environment}]</b>`,
      `<b>Symbol:</b> <code>${proposal.epic}</code> · <b>Skill:</b> <code>${proposal.skillId}</code>`,
      `<b>Side:</b> <b>${proposal.direction}</b> · <b>Size:</b> <code>${proposal.recommendedSize}</code>`,
      `<b>Entry:</b> <code>${proposal.entryPrice}</code> · <b>SL:</b> <code>${proposal.stopLoss}</code> · <b>TP:</b> <code>${proposal.takeProfit}</code>`,
      `<b>Conviction:</b> ${proposal.confidenceScore}/100`,
      `<b>Rationale:</b> ${proposal.rationale}`,
    ].join('\n');

    const sent = await this.sendMessage(msg, {
      inline_keyboard: [
        [
          { text: 'Approve', callback_data: `copilot:APPROVE:${proposal.proposalId}` },
          { text: 'Half Size', callback_data: `copilot:HALF:${proposal.proposalId}` },
          { text: 'Dismiss', callback_data: `copilot:DISMISS:${proposal.proposalId}` },
        ],
      ],
    });
    return sent.messageId ?? null;
  }

  public async handleIncomingCommand(
    rawCommand: string,
    actor = 'TelegramOperator'
  ): Promise<{ ok: boolean; reply: string }> {
    const cmdText = rawCommand.trim();
    this.lastCommandAt = new Date().toISOString();
    this.lastCommandText = cmdText;

    if (!this.handlers) {
      return { ok: false, reply: 'Command handlers are not initialized on server.' };
    }

    const parts = cmdText.split(/\s+/);
    const cmd = parts[0].toLowerCase();

    if (cmd.startsWith('copilot:')) {
      const [, decisionRaw, proposalId] = cmdText.split(':');
      const decision =
        decisionRaw === 'APPROVE' || decisionRaw === 'HALF' ? decisionRaw : 'DISMISS';
      const reply = await this.handlers.resolveCoPilotProposal(proposalId, decision, actor);
      if (this.isEnabled()) await this.sendMessage(reply);
      return { ok: true, reply };
    }

    let reply = '';
    switch (cmd) {
      case '/status':
        reply = this.handlers.getStatusSummary();
        break;
      case '/pause_all':
        reply = await this.handlers.pauseAllAutomation(actor);
        break;
      case '/flatten':
        reply = await this.handlers.flattenAllPositions(actor);
        break;
      case '/topup_demo': {
        const amount = Number(parts[1] ?? 10000);
        const safeAmount = Number.isFinite(amount) && amount > 0 ? Math.min(amount, 250_000) : 10000;
        reply = await this.handlers.topUpDemoAccount(safeAmount, actor);
        break;
      }
      case '/help':
      default:
        reply = [
          '<b>ATHEER Trading Pro — English Command Reference</b>',
          '/status — Live equity, open positions, and RiskWarden status',
          '/pause_all — Immediately disarm automated skill & ATIE loops',
          '/flatten — Emergency flatten all open positions via P0 Risk Exit lane',
          '/topup_demo [amount] — Credit Paper/Demo ledger via GL 3010->1010',
        ].join('\n');
        break;
    }

    if (this.isEnabled()) {
      await this.sendMessage(reply);
    }
    return { ok: true, reply };
  }
}
