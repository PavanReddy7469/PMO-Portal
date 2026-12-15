import { Global, Module } from '@nestjs/common';
import { BoardGateway } from './board.gateway';

@Global()
@Module({
  providers: [BoardGateway],
  exports: [BoardGateway],
})
export class RealtimeModule {}
