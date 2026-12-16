import { Module, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { type Env, envSchema } from './config/env.schema.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { APP_PIPE } from '@nestjs/core';
import { MailModule } from './mail/mail.module.js';
import { ThrottlerModule } from '@nestjs/throttler';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envSchema,
    }),
    PrismaModule,
    AuthModule,
    MailModule,
    ThrottlerModule.forRootAsync({
      inject: [ConfigService], // what Nest hands to the function below
      useFactory: (config: ConfigService<Env, true>) => [
        // the function that builds the settings
        { ttl: 60_000, limit: config.get('REGISTER_RATE_LIMIT') },
      ],
    }),
  ],
  providers: [{ provide: APP_PIPE, useClass: StandardSchemaValidationPipe }],
})
export class AppModule {}
