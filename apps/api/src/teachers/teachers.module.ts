import { Module } from '@nestjs/common';
import { FayedaModule } from '../fayeda/fayeda.module';
import { TimetableModule } from '../timetable/timetable.module';
import { UsersModule } from '../users/users.module';
import { TeacherCardsController } from './teacher-cards.controller';
import { TeachersController } from './teachers.controller';
import { TeacherDashboardService } from './teacher-dashboard.service';
import { TeacherScopeService } from './teacher-scope.service';
import { TeachersService } from './teachers.service';

@Module({
  imports: [UsersModule, TimetableModule, FayedaModule],
  controllers: [TeachersController, TeacherCardsController],
  providers: [TeachersService, TeacherScopeService, TeacherDashboardService],
  exports: [TeachersService, TeacherScopeService, TeacherDashboardService],
})
export class TeachersModule {}
