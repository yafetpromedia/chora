import { Module } from '@nestjs/common';
import { ExamAttendanceService } from './exam-attendance.service';
import { ExamSchedulesController } from './exam-schedules.controller';
import { ExamSchedulesService } from './exam-schedules.service';

@Module({
  controllers: [ExamSchedulesController],
  providers: [ExamSchedulesService, ExamAttendanceService],
  exports: [ExamSchedulesService],
})
export class ExamSchedulesModule {}
