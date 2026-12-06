import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import type { AuthUser } from '../common/auth.types';
import { PermissionsGuard } from '../common/guards/permissions.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SchoolTenantGuard } from '../common/guards/school-tenant.guard';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SchoolPermission } from '../common/permissions/school-permissions';
import { CreateTeacherDto } from './dto/create-teacher.dto';
import {
  AdminSetTeacherPhotoDto,
  ReviewTeacherPhotoDto,
  SubmitTeacherPhotoDto,
} from './dto/teacher-photo.dto';
import {
  HomeroomGroupNameDto,
  SetHomeroomGroupDto,
  SetHomeroomGroupLeaderDto,
  SetHomeroomGroupsDto,
} from './dto/set-homeroom-group.dto';
import { UpdateTeacherDto } from './dto/update-teacher.dto';
import { TeacherDashboardService } from './teacher-dashboard.service';
import { TeacherScopeService } from './teacher-scope.service';
import { TeachersService } from './teachers.service';

@Controller('schools/teachers')
@UseGuards(JwtAuthGuard, SchoolTenantGuard, RolesGuard, PermissionsGuard)
export class TeachersController {
  constructor(
    private readonly teachersService: TeachersService,
    private readonly teacherScopeService: TeacherScopeService,
    private readonly teacherDashboardService: TeacherDashboardService,
  ) {}

  @Get()
  @Roles('admin', 'staff')
  @RequirePermissions(SchoolPermission.TEACHERS_READ)
  list(
    @CurrentUser() user: AuthUser,
    @Query('group') group?: 'teachers' | 'staff',
  ) {
    return this.teachersService.list(user.schoolId, group);
  }

  @Get('photo-requests')
  @Roles('admin', 'staff')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  listPhotoRequests(@CurrentUser() user: AuthUser) {
    return this.teachersService.listPendingPhotoRequests(user.schoolId);
  }

  @Get('me')
  @Roles('admin', 'teacher')
  getMe(@CurrentUser() user: AuthUser) {
    return this.teachersService.getMe(user.schoolId, user.id);
  }

  @Post('me/photo')
  @Roles('teacher')
  submitMyPhoto(
    @CurrentUser() user: AuthUser,
    @Body() dto: SubmitTeacherPhotoDto,
  ) {
    return this.teachersService.submitMyPhoto(user.schoolId, user.id, dto);
  }

  @Delete('me/photo/pending')
  @Roles('teacher')
  cancelMyPendingPhoto(@CurrentUser() user: AuthUser) {
    return this.teachersService.cancelMyPendingPhoto(user.schoolId, user.id);
  }

  @Get('me/dashboard')
  @Roles('teacher')
  myDashboard(@CurrentUser() user: AuthUser) {
    return this.teacherDashboardService.getOverview(user.schoolId, user.id);
  }

  @Get('me/classes')
  @Roles('admin', 'teacher', 'staff')
  async myClasses(
    @CurrentUser() user: AuthUser,
    @Query('scope') scope?: string,
  ) {
    if (user.role === 'teacher') {
      const grades =
        scope === 'homeroom'
          ? await this.teacherScopeService.listHomeroomGradesForTeacher(
              user.schoolId,
              user.id,
            )
          : await this.teacherScopeService.listGradesForTeacher(
              user.schoolId,
              user.id,
            );
      return grades.map((g) => ({
        id: g.id,
        name: g.name,
        sortOrder: g.sortOrder,
        sections: g.sections.map((s) => ({ id: s.id, name: s.name })),
        _count: { students: 0 },
      }));
    }
    return this.teachersService.listGradesForSchool(user.schoolId);
  }

  @Get('me/students')
  @Roles('teacher')
  myHomeroomStudents(@CurrentUser() user: AuthUser) {
    return this.teachersService.listHomeroomStudents(user.schoolId, user.id);
  }

  @Post('me/students/group-names')
  @Roles('teacher')
  addHomeroomGroupName(
    @CurrentUser() user: AuthUser,
    @Body() dto: HomeroomGroupNameDto,
  ) {
    return this.teachersService.addHomeroomGroupName(
      user.schoolId,
      user.id,
      dto.name,
    );
  }

  @Patch('me/students/group-names')
  @Roles('teacher')
  renameHomeroomGroupName(
    @CurrentUser() user: AuthUser,
    @Body() dto: HomeroomGroupNameDto,
  ) {
    return this.teachersService.renameHomeroomGroupName(
      user.schoolId,
      user.id,
      dto.name,
      dto.nextName ?? '',
    );
  }

  @Post('me/students/group-names/auto-assign')
  @Roles('teacher')
  autoAssignHomeroomGroups(@CurrentUser() user: AuthUser) {
    return this.teachersService.autoAssignHomeroomGroups(user.schoolId, user.id);
  }

  @Delete('me/students/group-names')
  @Roles('teacher')
  deleteHomeroomGroupName(
    @CurrentUser() user: AuthUser,
    @Query('name') name: string,
  ) {
    return this.teachersService.deleteHomeroomGroupName(
      user.schoolId,
      user.id,
      name ?? '',
    );
  }

  @Patch('me/students/group')
  @Roles('teacher')
  setHomeroomGroups(
    @CurrentUser() user: AuthUser,
    @Body() dto: SetHomeroomGroupsDto,
  ) {
    return this.teachersService.setHomeroomGroups(
      user.schoolId,
      user.id,
      dto.studentProfileIds,
      dto.group,
    );
  }

  @Patch('me/students/:studentProfileId/group-leader')
  @Roles('teacher')
  setHomeroomGroupLeader(
    @CurrentUser() user: AuthUser,
    @Param('studentProfileId') studentProfileId: string,
    @Body() dto: SetHomeroomGroupLeaderDto,
  ) {
    return this.teachersService.setHomeroomGroupLeader(
      user.schoolId,
      user.id,
      studentProfileId,
      dto.leader,
    );
  }

  @Patch('me/students/:studentProfileId/group')
  @Roles('teacher')
  setHomeroomGroup(
    @CurrentUser() user: AuthUser,
    @Param('studentProfileId') studentProfileId: string,
    @Body() dto: SetHomeroomGroupDto,
  ) {
    return this.teachersService.setHomeroomGroup(
      user.schoolId,
      user.id,
      studentProfileId,
      dto.group,
    );
  }

  @Post()
  @Roles('admin')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTeacherDto) {
    return this.teachersService.create(user.schoolId, dto);
  }

  @Patch(':userId')
  @Roles('admin')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  update(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
    @Body() dto: UpdateTeacherDto,
  ) {
    return this.teachersService.update(user.schoolId, userId, dto);
  }

  @Patch(':userId/photo/review')
  @Roles('admin', 'staff')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  reviewPhoto(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
    @Body() dto: ReviewTeacherPhotoDto,
  ) {
    return this.teachersService.reviewPhoto(
      user.schoolId,
      userId,
      user.id,
      dto,
    );
  }

  @Patch(':userId/photo')
  @Roles('admin', 'staff')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  setPhoto(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
    @Body() dto: AdminSetTeacherPhotoDto,
  ) {
    return this.teachersService.adminSetPhoto(
      user.schoolId,
      userId,
      user.id,
      dto,
    );
  }

  @Delete(':userId/photo')
  @Roles('admin', 'staff')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  clearPhoto(
    @CurrentUser() user: AuthUser,
    @Param('userId') userId: string,
  ) {
    return this.teachersService.adminClearPhoto(user.schoolId, userId);
  }

  @Delete(':userId')
  @Roles('admin')
  @RequirePermissions(SchoolPermission.TEACHERS_MANAGE)
  remove(@CurrentUser() user: AuthUser, @Param('userId') userId: string) {
    return this.teachersService.remove(user.schoolId, userId);
  }
}
