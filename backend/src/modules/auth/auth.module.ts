import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { JWT_ACCEPTED_ISSUERS, JWT_ISSUER } from '../../common/types/principal';
import { AccessControlService } from './access-control.service';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { CustomerAuthController } from './customer-auth.controller';
import { CustomerAuthService } from './customer-auth.service';
import { PasswordService } from './password.service';
import { TokenService } from './token.service';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('jwt.accessSecret'),
        signOptions: { issuer: JWT_ISSUER, algorithm: 'HS256' },
        verifyOptions: { issuer: [...JWT_ACCEPTED_ISSUERS], algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AdminAuthController, CustomerAuthController],
  providers: [AccessControlService, TokenService, PasswordService, AdminAuthService, CustomerAuthService],
  exports: [AccessControlService, TokenService, PasswordService, CustomerAuthService],
})
export class AuthModule {}
