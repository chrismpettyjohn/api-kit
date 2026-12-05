# @ex-operato/api-kit

NestJS backend modules for Discord auth, notifications, bridges and Postgres migrations.

```sh
bun add @ex-operato/api-kit @nestjs/common@^11 @nestjs/core@^11 @nestjs/platform-express@^11 drizzle-orm@^0.38 postgres@^3 zod@^3
```

```ts
import {ApiKitModule, AuthModule, DatabaseModule, NotificationModule} from '@ex-operato/api-kit';

@Module({
  imports: [
    ApiKitModule.forRoot(options),
    DatabaseModule.forRoot({url, schema}),
    NotificationModule.forRoot(),
    AuthModule.forRoot(),
  ],
})
export class AppModule {}
```
