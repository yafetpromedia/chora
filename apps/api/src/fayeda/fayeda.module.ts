import { Module } from '@nestjs/common';
import { FayedaController, FayedaSignupController } from './fayeda.controller';
import { FayedaService } from './fayeda.service';

@Module({
  controllers: [FayedaController, FayedaSignupController],
  providers: [FayedaService],
  exports: [FayedaService],
})
export class FayedaModule {}
