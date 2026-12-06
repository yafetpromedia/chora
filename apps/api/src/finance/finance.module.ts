import { Module } from '@nestjs/common';
import { ChapaModule } from '../payments/chapa.module';
import { ResultsModule } from '../results/results.module';
import { FinanceController } from './finance.controller';
import { FinanceService } from './finance.service';

@Module({
  imports: [ChapaModule, ResultsModule],
  controllers: [FinanceController],
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
