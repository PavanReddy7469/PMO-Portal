import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { UsersController } from './users.controller';
import { AuthModule } from '../auth/auth.module';
import { AuditService } from '../common/audit.service';

@Module({
  imports: [AuthModule],
  providers: [UsersService, AuditService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
