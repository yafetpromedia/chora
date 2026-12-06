import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import type { AuthUser } from '../common/auth.types';
import { SchoolTenantGuard } from '../common/guards/school-tenant.guard';
import { AuthService } from './auth.service';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { JoinInviteDto } from './dto/join-invite.dto';
import { JoinSchoolDto } from './dto/join-school.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { RegisterSchoolDto } from './dto/register-school.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { VerifyStudentEnrollmentDto } from './dto/verify-student-enrollment.dto';
import { JwtAuthGuard } from './jwt-auth.guard';

function clientOf(req: Request) {
  const forwarded = req.headers['x-forwarded-for'];
  const fromHeader = Array.isArray(forwarded) ? forwarded[0] : forwarded;
  const ip = fromHeader?.split(',')[0]?.trim() || req.ip;
  const agent = req.headers['user-agent'];
  return {
    userAgent: Array.isArray(agent) ? agent[0] : agent,
    ip,
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  login(@Body() dto: LoginDto, @Req() req: Request) {
    return this.authService.login(dto, clientOf(req));
  }

  @Post('forgot-password')
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto);
  }

  @Post('reset-password')
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto);
  }

  @Get('school-code/:code')
  validateSchoolCode(@Param('code') code: string) {
    return this.authService.validateSchoolCode(code);
  }

  @Post('verify-student')
  verifyStudent(@Body() dto: VerifyStudentEnrollmentDto) {
    return this.authService.verifyStudentEnrollment(dto);
  }

  @Get('platform-config')
  platformConfig() {
    return this.authService.getPublicPlatformConfig();
  }

  @Post('register-school')
  registerSchool(@Body() dto: RegisterSchoolDto, @Req() req: Request) {
    return this.authService.registerSchool(dto, clientOf(req));
  }

  @Post('join-school')
  joinSchool(@Body() dto: JoinSchoolDto) {
    return this.authService.joinSchool(dto);
  }

  @Post('join-invite')
  joinInvite(@Body() dto: JoinInviteDto, @Req() req: Request) {
    return this.authService.joinInvite(dto, clientOf(req));
  }

  @Post('google')
  google(@Body() dto: GoogleAuthDto, @Req() req: Request) {
    return this.authService.googleLogin(dto, clientOf(req));
  }

  @Post('refresh')
  refresh(@Body() dto: RefreshTokenDto, @Req() req: Request) {
    return this.authService.refresh(dto, clientOf(req));
  }

  @Get('me')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  me(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Get('profile')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  profile(@CurrentUser() user: AuthUser) {
    return this.authService.getProfile(user);
  }

  @Patch('profile')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  updateProfile(@CurrentUser() user: AuthUser, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(user, dto);
  }

  @Get('sessions')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  sessions(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.authService.listSessions(user, clientOf(req));
  }

  @Post('sessions/revoke-others')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  revokeOthers(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.authService.revokeOtherDeviceSessions(user, clientOf(req));
  }

  @Delete('sessions/:id')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  revokeOne(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.authService.revokeOneSession(user, id);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard, SchoolTenantGuard)
  logout(@CurrentUser() user: AuthUser) {
    return this.authService.logoutSession(user);
  }
}

