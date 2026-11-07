import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';
import {DiscordError, DiscordErrorCode, discordRequest} from './discord.api.js';
import {Inject, Injectable, Logger, type OnModuleInit} from '@nestjs/common';

export interface DiscordMessageRef {
  channelId: string;
  messageId: string;
}

@Injectable()
export class DiscordBotService implements OnModuleInit {
  private readonly log = new Logger(DiscordBotService.name);
  private readonly secret: string | undefined;
  readonly enabled: boolean;

  constructor(@Inject(API_KIT_OPTIONS) opts: ApiKitOptions) {
    this.secret = opts.discord.botSecret;
    this.enabled = !!this.secret;
  }

  onModuleInit() {
    if (!this.enabled) this.log.warn('Discord bot secret is not set; Discord DMs are disabled');
  }

  async sendDm(discordUserId: string, message: object): Promise<DiscordMessageRef> {
    const channel = await this.request<{id: string}>('POST', '/users/@me/channels', {recipient_id: discordUserId});
    const sent = await this.request<{id: string}>('POST', `/channels/${channel.id}/messages`, message);
    return {channelId: channel.id, messageId: sent.id};
  }

  async deleteMessage({channelId, messageId}: DiscordMessageRef): Promise<void> {
    try {
      await this.request('DELETE', `/channels/${channelId}/messages/${messageId}`);
    } catch (e) {
      if (!(e instanceof DiscordError) || !e.is(DiscordErrorCode.UnknownMessage, DiscordErrorCode.UnknownChannel)) throw e;
    }
  }

  private request<T>(method: 'POST' | 'DELETE', path: string, body?: object): Promise<T> {
    if (!this.secret) throw new Error('Discord bot is not configured');
    return discordRequest(path, {
      method,
      headers: {Authorization: `Bot ${this.secret}`, ...(body && {'Content-Type': 'application/json'})},
      body: body && JSON.stringify(body),
    });
  }
}
