import {ZodBody} from '../common/zod.js';
import {UserId} from '../auth/auth.decorators.js';
import {NotificationService} from './notification.service.js';
import {WebPushNotificationProvider} from './web-push.provider.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';
import {BadRequestException, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Put} from '@nestjs/common';
import {
  PushSubscriptionInput,
  PushUnsubscribeInput,
  type NotificationInbox,
  type PushSettings,
  type UnreadCount,
} from '../contracts/notification.js';

@Controller('notifications')
export class NotificationController {
  constructor(
    private notifications: NotificationService,
    private push: WebPushNotificationProvider,
    @Inject(API_KIT_OPTIONS) private opts: ApiKitOptions,
  ) {}

  @Get()
  inbox(@UserId() u: string): Promise<NotificationInbox> {
    return this.notifications.inbox(u);
  }

  @Delete()
  @HttpCode(204)
  clear(@UserId() u: string): Promise<void> {
    return this.notifications.clear(u);
  }

  @Get('unread')
  unread(@UserId() u: string): Promise<UnreadCount> {
    return this.notifications.unreadCount(u);
  }

  @Post('read')
  @HttpCode(204)
  markAllRead(@UserId() u: string): Promise<void> {
    return this.notifications.markAllRead(u);
  }

  @Post(':id/read')
  @HttpCode(204)
  markRead(@UserId() u: string, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.notifications.markRead(u, id);
  }

  @Post('test')
  @HttpCode(204)
  async test(@UserId() u: string): Promise<void> {
    await this.notifications.notify(u, {title: this.opts.appName, body: 'Notifications are working.', url: '/notifications'});
  }

  @Get('push')
  pushSettings(): PushSettings {
    return this.push.settings();
  }

  @Put('push/subscription')
  @HttpCode(204)
  subscribe(@UserId() u: string, @ZodBody(PushSubscriptionInput) body: PushSubscriptionInput): Promise<void> {
    if (!this.push.available) throw new BadRequestException('Push notifications are not set up on this server.');
    return this.push.subscribe(u, body);
  }

  @Delete('push/subscription')
  @HttpCode(204)
  unsubscribe(@UserId() u: string, @ZodBody(PushUnsubscribeInput) body: PushUnsubscribeInput): Promise<void> {
    return this.push.unsubscribe(u, body.endpoint);
  }
}
