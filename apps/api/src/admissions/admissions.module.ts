import { Module } from '@nestjs/common';
import { FayedaModule } from '../fayeda/fayeda.module';
import { ResultsModule } from '../results/results.module';
import { StudentsModule } from '../students/students.module';
import { AdmissionsController } from './admissions.controller';
import { AdmissionsService } from './admissions.service';

@Module({
  imports: [StudentsModule, ResultsModule, FayedaModule],
  controllers: [AdmissionsController],
  providers: [AdmissionsService],
  exports: [AdmissionsService],
})
export class AdmissionsModule {}
