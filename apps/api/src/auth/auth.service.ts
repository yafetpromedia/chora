import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { compare, hashSync } from 'bcrypt';
import { AuthUser } from '../common/auth.types';
import { PermissionsService } from '../permissions/permissions.service';
import { SchoolsService } from '../schools/schools.service';
import { UsersService } from '../users/users.service';
import { GoogleAuthDto } from './dto/google-auth.dto';
import { JoinSchoolDto } from './dto/join-school.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { JoinInviteDto } from './dto/join-invite.dto';
import { RegisterSchoolDto } from './dto/register-school.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { VerifyStudentEnrollmentDto } from './dto/verify-student-enrollment.dto';
import { InvitesService } from '../schools/invites.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { PrismaService } from '../prisma/prisma.service';
import { resolveClassGroups } from '../students/class-group';
import { EmailService } from '../email/email.service';
import {
  FAYEDA_SIGNUP_SCOPE,
  FayedaService,
} from '../fayeda/fayeda.service';
import { PlatformSettingsService } from '../platform/platform-settings.service';
import { normalizeUsername } from '../users/username.util';
import { Prisma, UserRole as PrismaUserRole } from '@prisma/client';
import {
  describeDevice,
  findRecentSession,
  findSession,
  hashToken,
  insertSession,
  listActiveSessions,
  newSessionId,
  revokeOtherSessions,
  revokeSession,
  rotateSession,
  sessionIsActive,
  touchSession,
  type SessionClient,
} from './auth-session.store';

@Injectable()
export class AuthService {
  constructor(
    private readonly usersService: UsersService,
    private readonly schoolsService: SchoolsService,
    private readonly invitesService: InvitesService,
    private readonly subscriptionsService: SubscriptionsService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly permissionsService: PermissionsService,
    private readonly prisma: PrismaService,
    private readonly platformSettings: PlatformSettingsService,
    private readonly fayeda: FayedaService,
    @Optional() private readonly email?: EmailService,
  ) {}

  async getProfile(actor: AuthUser) {
    const user = await this.prisma.user.findFirst({
      where: { id: actor.id, schoolId: actor.schoolId },
      include: {
        roleTemplate: { select: { slug: true, name: true } },
        studentProfile: {
          include: {
            grade: { select: { name: true } },
            section: { select: { name: true } },
          },
        },
        teacherProfile: {
          include: {
            homeroomGrade: { select: { name: true } },
            homeroomSection: { select: { name: true } },
            assignments: {
              include: {
                grade: { select: { name: true } },
                section: { select: { name: true } },
                subject: { select: { name: true } },
                academicYear: { select: { isCurrent: true } },
              },
            },
          },
        },
        parentLinks: {
          include: {
            student: {
              include: {
                user: { select: { firstName: true, lastName: true } },
                grade: { select: { name: true } },
                section: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const currentYear = user.teacherProfile
      ? await this.prisma.academicYear.findFirst({
          where: { schoolId: actor.schoolId, isCurrent: true },
          select: { id: true },
        })
      : null;
    const classSubjects = user.teacherProfile
      ? await this.prisma.classSubject.findMany({
          where: {
            schoolId: actor.schoolId,
            teacherId: user.id,
            ...(currentYear ? { academicYearId: currentYear.id } : {}),
          },
          include: {
            subject: { select: { name: true } },
            grade: { select: { name: true } },
            section: { select: { name: true } },
          },
          orderBy: [{ grade: { sortOrder: 'asc' } }, { subject: { name: 'asc' } }],
        })
      : [];

    const school = await this.prisma.school.findUnique({
      where: { id: actor.schoolId },
      select: { id: true, name: true, joinCode: true },
    });
    if (!school) {
      throw new NotFoundException('School not found');
    }

    const resolved = await this.permissionsService.resolveForUser(user.id);
    const photoUrl = await this.readPhotoUrl(user.id);
    const classGroups = await resolveClassGroups(this.prisma, [
      ...(user.studentProfile
        ? [
            {
              id: user.studentProfile.id,
              schoolId: user.studentProfile.schoolId,
              gradeId: user.studentProfile.gradeId,
              sectionId: user.studentProfile.sectionId,
              homeroomGroup: user.studentProfile.homeroomGroup,
            },
          ]
        : []),
      ...user.parentLinks.map((link) => ({
        id: link.student.id,
        schoolId: link.student.schoolId,
        gradeId: link.student.gradeId,
        sectionId: link.student.sectionId,
        homeroomGroup: link.student.homeroomGroup,
      })),
    ]);
    const ownGroup = user.studentProfile
      ? classGroups.get(user.studentProfile.id)
      : undefined;

    return {
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        phone: user.phone,
        photoUrl,
        role: user.role,
        externalRef: user.externalRef,
        roleTemplateSlug: resolved.roleTemplateSlug,
        roleTemplateName: resolved.roleTemplateName,
        permissions: resolved.permissions,
        createdAt: user.createdAt,
      },
      school,
      student: user.studentProfile
        ? {
            grade: user.studentProfile.grade.name,
            section: user.studentProfile.section?.name ?? null,
            fan: user.studentProfile.fan,
            dateOfBirth: user.studentProfile.dateOfBirth,
            parentsCanViewResults: user.studentProfile.parentsCanViewResults,
            classGroup: ownGroup?.classGroup ?? null,
            classGroupLeader: ownGroup?.classGroupLeader ?? null,
            isClassGroupLeader: ownGroup?.isClassGroupLeader ?? false,
          }
        : null,
      teacher: user.teacherProfile
        ? {
            homeroomGrade: user.teacherProfile.homeroomGrade?.name ?? null,
            homeroomSection: user.teacherProfile.homeroomSection?.name ?? null,
            subjects: [
              ...classSubjects.map((slot) => ({
                subject: slot.subject.name,
                grade: slot.grade.name,
                section: slot.section?.name ?? null,
              })),
              ...user.teacherProfile.assignments
                .filter((assignment) => !assignment.isHomeroom && assignment.subject?.name)
                .map((assignment) => ({
                  subject: assignment.subject!.name,
                  grade: assignment.grade.name,
                  section: assignment.section?.name ?? null,
                })),
            ]
              .filter(
                (row, index, rows) =>
                  rows.findIndex(
                    (other) =>
                      other.subject === row.subject &&
                      other.grade === row.grade &&
                      other.section === row.section,
                  ) === index,
              )
              .sort((a, b) =>
                `${a.subject} ${a.grade} ${a.section ?? ''}`.localeCompare(
                  `${b.subject} ${b.grade} ${b.section ?? ''}`,
                ),
              ),
          }
        : null,
      children: user.parentLinks.map((link) => {
        const group = classGroups.get(link.student.id);
        return {
          name: `${link.student.user.firstName} ${link.student.user.lastName}`.trim(),
          grade: link.student.grade.name,
          section: link.student.section?.name ?? null,
          classGroup: group?.classGroup ?? null,
          classGroupLeader: group?.classGroupLeader ?? null,
        };
      }),
    };
  }

  private async readPhotoUrl(userId: string) {
    const rows = await this.prisma.$queryRaw<Array<{ photoUrl: string | null }>>(
      Prisma.sql`SELECT "photoUrl" FROM "User" WHERE "id" = ${userId} LIMIT 1`,
    );
    return rows[0]?.photoUrl ?? null;
  }

  async updateProfile(actor: AuthUser, dto: UpdateProfileDto) {
    const user = await this.prisma.user.findFirst({
      where: { id: actor.id, schoolId: actor.schoolId },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const data: {
      username?: string;
      email?: string;
      firstName?: string;
      lastName?: string;
      phone?: string | null;
      passwordHash?: string;
    } = {};
    let photoUrl: string | null | undefined;

    if (dto.username?.trim()) {
      data.username = await this.usersService.assertUsernameAvailable(
        actor.schoolId,
        dto.username,
        actor.id,
      );
    }
    if (dto.email?.trim()) {
      data.email = await this.usersService.assertEmailAvailable(
        dto.email,
        actor.id,
      );
    }
    if (dto.firstName?.trim()) data.firstName = dto.firstName.trim();
    if (dto.lastName?.trim()) data.lastName = dto.lastName.trim();
    if (dto.phone !== undefined) {
      data.phone = dto.phone.trim() || null;
    }
    if (dto.photoUrl !== undefined) {
      const photo = dto.photoUrl.trim();
      if (photo && !photo.startsWith('data:image/')) {
        throw new BadRequestException('Photo must be an image upload');
      }
      if (photo.length > 3_000_000) {
        throw new BadRequestException('Photo file is too large (max 2 MB)');
      }
      photoUrl = photo || null;
    }
    if (dto.newPassword) {
      data.passwordHash = hashSync(dto.newPassword, 10);
    }

    const hasUserUpdates = Object.keys(data).length > 0 || photoUrl !== undefined;
    const hasPrivacyUpdate =
      actor.role === 'student' && dto.parentsCanViewResults !== undefined;

    if (!hasUserUpdates && !hasPrivacyUpdate) {
      return this.getProfile(actor);
    }

    if (Object.keys(data).length > 0) {
      await this.prisma.user.update({
        where: { id: user.id },
        data,
      });
    }
    if (photoUrl !== undefined) {
      await this.prisma.$executeRaw(
        Prisma.sql`UPDATE "User" SET "photoUrl" = ${photoUrl} WHERE "id" = ${user.id}`,
      );
    }

    if (dto.newPassword && user.role === 'student') {
      await this.prisma.studentProfile.updateMany({
        where: { userId: user.id },
        data: { portalTempPassword: null },
      });
    }

    if (dto.newPassword) {
      await revokeOtherSessions(this.prisma, user.id, actor.sid);
      await this.email?.enqueueSafe({
        to: user.email,
        category: 'password_change',
        templateId: 'password_change',
        schoolId: user.schoolId,
        idempotencyKey: `password-change:${user.id}:${Date.now()}`,
        vars: { firstName: data.firstName ?? user.firstName },
      });
    }

    if (hasPrivacyUpdate) {
      await this.prisma.studentProfile.updateMany({
        where: { userId: user.id, schoolId: actor.schoolId },
        data: { parentsCanViewResults: dto.parentsCanViewResults },
      });
    }

    return this.getProfile(actor);
  }

  async getPublicPlatformConfig() {
    const settings = await this.platformSettings.getSettings();
    return {
      platformName: settings.platformName,
      allowSelfRegistration: settings.allowSelfRegistration,
      maintenanceMode: settings.maintenanceMode,
      maintenanceMessage: settings.maintenanceMessage,
      welcomeMessage: settings.welcomeMessage,
      supportEmail: settings.supportEmail,
      supportPhone: settings.supportPhone,
      defaultCountry: settings.defaultCountry,
      defaultTrialDays: settings.defaultTrialDays,
      landingHeroImageUrl: settings.landingHeroImageUrl,
      demoVideoUrl: settings.demoVideoUrl,
      demoVideoThumbnailUrl: settings.demoVideoThumbnailUrl,
      productDocsUrl: settings.productDocsUrl,
      productDocsThumbnailUrl: settings.productDocsThumbnailUrl,
      socialInstagramUrl: settings.socialInstagramUrl,
      socialFacebookUrl: settings.socialFacebookUrl,
      socialLinkedinUrl: settings.socialLinkedinUrl,
      socialYoutubeUrl: settings.socialYoutubeUrl,
      socialTiktokUrl: settings.socialTiktokUrl,
      socialGithubUrl: settings.socialGithubUrl,
    };
  }

  async registerSchool(dto: RegisterSchoolDto, client?: SessionClient) {
    const settings = await this.platformSettings.getSettings();
    if (settings.maintenanceMode) {
      throw new ForbiddenException(
        settings.maintenanceMessage?.trim() ||
          'New school registration is temporarily unavailable.',
      );
    }
    if (!settings.allowSelfRegistration) {
      throw new ForbiddenException(
        'Self-service school registration is disabled. Contact Chora support.',
      );
    }

    const verified = dto.fayedaVerificationToken
      ? this.fayeda.consumeVerificationToken(
          FAYEDA_SIGNUP_SCOPE,
          dto.fayedaVerificationToken,
        )
      : null;

    const school = await this.schoolsService.createSchool({
      name: dto.schoolName,
      schoolType: dto.schoolType,
      address: dto.address,
      email: dto.schoolEmail,
      logoUrl: dto.logoUrl,
      country: dto.country,
      phone: dto.phone,
      curriculumPackageKey: dto.curriculumPackageKey,
      gradePreset: dto.gradePreset,
    });

    const user = await this.usersService.createUser({
      username: dto.username,
      email: dto.email,
      phone: verified?.phone ?? undefined,
      password: dto.password,
      firstName: verified?.firstName ?? dto.adminFirstName,
      lastName: verified?.lastName ?? dto.adminLastName,
      role: 'admin',
      schoolId: school.id,
      schoolJoinCode: school.joinCode,
    });
    if (verified) {
      await this.fayeda.stampUser(user.id, verified);
    }
    await this.sendAccountOpened(user, school.name, true);

    const payload = await this.toSchoolPayload(user);

    const tokens = await this.issueSchoolTokens(payload, client);
    return {
      ...tokens,
      school: {
        id: school.id,
        name: school.name,
        slug: school.slug,
        joinCode: school.joinCode,
        setupComplete: school.setupComplete,
        logoUrl: school.logoUrl,
        primaryColor: school.primaryColor,
        accentColor: school.accentColor,
        accentDeep: school.accentDeep,
      },
    };
  }

  async joinInvite(dto: JoinInviteDto, client?: SessionClient) {
    const { schoolId, role } = await this.invitesService.consumeInvite(
      dto.inviteToken,
    );

    if (
      role === 'student' &&
      !dto.externalRef?.trim() &&
      !dto.username?.trim()
    ) {
      throw new BadRequestException(
        'Student ID is required for student accounts',
      );
    }

    const school = await this.schoolsService.findById(schoolId);
    if (!school) {
      throw new BadRequestException('School no longer exists');
    }

    await this.subscriptionsService.assertCanAddUser(schoolId, role);

    const studentId = dto.externalRef?.trim();
    const user = await this.usersService.createUser({
      username: role === 'student' && studentId ? studentId : dto.username,
      email: dto.email,
      password: dto.password,
      firstName: dto.firstName,
      lastName: dto.lastName,
      role,
      schoolId,
      schoolJoinCode: school.joinCode,
      externalRef: studentId || undefined,
    });
    await this.sendAccountOpened(user, school.name, false);

    const payload = await this.toSchoolPayload(user);

    const tokens = await this.issueSchoolTokens(payload, client);
    return {
      ...tokens,
      school: {
        id: school.id,
        name: school.name,
        joinCode: school.joinCode,
        logoUrl: school.logoUrl,
        primaryColor: school.primaryColor,
        accentColor: school.accentColor,
        accentDeep: school.accentDeep,
      },
    };
  }

  async joinSchool(dto: JoinSchoolDto) {
    if (dto.role !== 'student') {
      throw new ForbiddenException(
        'Teachers and parents must join using an invite link from your school admin.',
      );
    }

    const school = await this.schoolsService.findByJoinCode(dto.schoolCode);
    const studentId = dto.externalRef?.trim();
    if (!studentId) {
      throw new BadRequestException(
        'Student ID is required for student accounts',
      );
    }

    await this.verifyEnrolledStudent(
      school.id,
      studentId,
      dto.firstName,
      dto.lastName,
    );

    throw new ConflictException(
      'Your portal account is ready. Sign in with your school code, student ID, and password from your school admin.',
    );
  }

  async verifyStudentEnrollment(dto: VerifyStudentEnrollmentDto) {
    const school = await this.schoolsService.findByJoinCode(dto.schoolCode);
    const student = await this.verifyEnrolledStudent(
      school.id,
      dto.studentId,
      dto.firstName,
      dto.lastName,
    );

    return {
      schoolName: school.name,
      joinCode: school.joinCode,
      studentId: student.externalRef ?? student.username,
      studentName: `${student.firstName} ${student.lastName}`.trim(),
      message:
        'You are enrolled. Sign in with your school code, student ID, and password from your admin.',
    };
  }

  private appUrl() {
    return this.configService.get<string>('WEB_APP_URL')?.replace(/\/$/, '') ?? '';
  }

  private async sendAccountOpened(
    user: { id: string; email: string; firstName: string; schoolId: string },
    schoolName: string,
    trial: boolean,
  ) {
    const actionUrl = this.appUrl();
    await this.email?.enqueueSafe({
      to: user.email,
      category: 'welcome',
      templateId: 'welcome',
      schoolId: user.schoolId,
      idempotencyKey: `welcome:${user.id}`,
      vars: { firstName: user.firstName, schoolName, actionUrl },
    });
    if (!trial) return;
    await this.email?.enqueueSafe({
      to: user.email,
      category: 'trial_activation',
      templateId: 'trial_activation',
      schoolId: user.schoolId,
      idempotencyKey: `trial:${user.schoolId}`,
      vars: { firstName: user.firstName, schoolName, actionUrl },
    });
  }

  private async verifyEnrolledStudent(
    schoolId: string,
    studentId: string,
    firstName: string,
    lastName: string,
  ) {
    const normalizedId = studentId.trim().toUpperCase();
    const student = await this.prisma.user.findFirst({
      where: {
        schoolId,
        role: PrismaUserRole.student,
        studentProfile: { isNot: null },
        OR: [
          { externalRef: normalizedId },
          { username: normalizeUsername(normalizedId) },
        ],
      },
    });

    if (!student) {
      throw new BadRequestException(
        'Student ID not recognized. Ask your school admin to enroll you first.',
      );
    }

    const fn = firstName.trim().toLowerCase();
    const ln = lastName.trim().toLowerCase();
    if (
      student.firstName.trim().toLowerCase() !== fn ||
      student.lastName.trim().toLowerCase() !== ln
    ) {
      throw new BadRequestException(
        'Your name does not match school records for this Student ID.',
      );
    }

    return student;
  }

  async googleLogin(dto: GoogleAuthDto, sessionClient?: SessionClient) {
    const clientId = this.configService.get<string>('GOOGLE_CLIENT_ID');
    if (!clientId) {
      throw new BadRequestException('Google sign-in is not configured');
    }

    const client = new OAuth2Client(clientId);
    let payload: { email?: string };
    try {
      const ticket = await client.verifyIdToken({
        idToken: dto.credential,
        audience: clientId,
      });
      payload = ticket.getPayload() ?? {};
    } catch {
      throw new UnauthorizedException('Invalid Google token');
    }

    if (!payload.email) {
      throw new UnauthorizedException('Google account has no email');
    }

    const user = await this.usersService.findByEmail(payload.email);
    if (!user) {
      throw new UnauthorizedException(
        'No account found. Register your school or join with a school code.',
      );
    }

    return this.issueSchoolTokens(
      await this.toSchoolPayload(user),
      sessionClient,
    );
  }

  async login(dto: LoginDto, client?: SessionClient) {
    const school = await this.schoolsService.findByJoinCode(dto.schoolCode);

    const user = await this.usersService.findByLoginIdentifier(
      dto.username,
      school.id,
    );
    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (user.schoolId !== school.id) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const passwordMatches = await compare(dto.password, user.passwordHash);
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid credentials');
    }

    return this.issueSchoolTokens(await this.toSchoolPayload(user), client);
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const hidden = { ok: true as const, delivered: false as const };
    let schoolId = '';
    try {
      const school = await this.schoolsService.findByJoinCode(dto.schoolCode);
      schoolId = school.id;
    } catch {
      return hidden;
    }

    let user: Awaited<ReturnType<UsersService['findByLoginIdentifier']>>;
    try {
      user = await this.usersService.findByLoginIdentifier(dto.username, schoolId);
    } catch {
      return hidden;
    }
    if (!user || user.schoolId !== schoolId) return hidden;

    const token = await this.jwtService.signAsync(
      {
        purpose: 'password_reset',
        sub: user.id,
        schoolId: user.schoolId,
        ph: user.passwordHash.slice(0, 29),
      },
      { expiresIn: 30 * 60 },
    );
    const path = `/reset-password?token=${encodeURIComponent(token)}`;
    const resetUrl = `${this.appUrl() || 'http://localhost:3000'}${path}`;

    let delivered = false;
    if (this.email) {
      try {
        const result = await this.email.enqueue({
          to: user.email,
          category: 'password_reset',
          templateId: 'password_reset',
          schoolId: user.schoolId,
          idempotencyKey: `password-reset:${user.id}:${Math.floor(Date.now() / 60_000)}`,
          vars: { firstName: user.firstName, actionUrl: resetUrl },
        });
        delivered = Boolean(result.sent || result.queued || result.duplicate);
      } catch {
        delivered = false;
      }
    }

    const production = this.configService.get<string>('NODE_ENV') === 'production';
    if (delivered || production) return { ok: true as const, delivered };
    return { ok: true as const, delivered: false as const, resetUrl: path };
  }

  async resetPassword(dto: ResetPasswordDto) {
    let payload: { purpose?: string; sub?: string; schoolId?: string; ph?: string };
    try {
      payload = await this.jwtService.verifyAsync(dto.token);
    } catch {
      throw new BadRequestException('This reset link is invalid or has expired.');
    }
    if (payload.purpose !== 'password_reset' || !payload.sub || !payload.ph) {
      throw new BadRequestException('This reset link is invalid or has expired.');
    }

    const user = await this.usersService.findById(payload.sub);
    if (
      !user ||
      user.passwordHash.slice(0, 29) !== payload.ph ||
      (payload.schoolId && user.schoolId !== payload.schoolId)
    ) {
      throw new BadRequestException('This reset link is invalid or has expired.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashSync(dto.password, 10) },
    });
    if (user.role === 'student') {
      await this.prisma.studentProfile.updateMany({
        where: { userId: user.id },
        data: { portalTempPassword: null },
      });
    }
    await revokeOtherSessions(this.prisma, user.id);
    return { ok: true as const };
  }

  async validateSchoolCode(code: string) {
    const school = await this.schoolsService.findByJoinCode(code);
    return {
      name: school.name,
      joinCode: school.joinCode,
      logoUrl: school.logoUrl,
      primaryColor: school.primaryColor,
      accentColor: school.accentColor,
      accentDeep: school.accentDeep,
    };
  }

  async validateUserById(id: string): Promise<AuthUser | null> {
    const user = await this.usersService.findById(id);
    if (!user) {
      return null;
    }

    return await this.toSchoolPayload(user);
  }

  async refresh(dto: RefreshTokenDto, client?: SessionClient) {
    const refreshSecret = this.configService.get<string>(
      'JWT_REFRESH_SECRET',
      'dev-refresh-secret',
    );
    const payload = await this.jwtService.verifyAsync<{
      id: string;
      scope?: string;
      sid?: string;
    }>(dto.refreshToken, {
      secret: refreshSecret,
    });

    if (payload.scope === 'platform') {
      throw new UnauthorizedException('Use platform refresh endpoint');
    }

    const user = await this.validateUserById(payload.id);
    if (!user) {
      throw new UnauthorizedException('User no longer exists');
    }

    if (payload.sid) {
      const row = await findSession(this.prisma, payload.sid);
      if (
        !row ||
        !sessionIsActive(row, user.id) ||
        row.refreshHash !== hashToken(dto.refreshToken)
      ) {
        throw new UnauthorizedException(
          'This sign-in was ended. Sign in again.',
        );
      }
      return this.issueSchoolTokens(user, { ...client, sid: payload.sid });
    }

    return this.issueSchoolTokens(user, client);
  }

  async assertSessionActive(sid: string, userId: string) {
    const row = await findSession(this.prisma, sid);
    if (!row || !sessionIsActive(row, userId)) {
      throw new UnauthorizedException('This sign-in was ended. Sign in again.');
    }
    await touchSession(this.prisma, sid);
  }

  async listSessions(actor: AuthUser, client?: SessionClient) {
    let accessToken: string | undefined;
    let refreshToken: string | undefined;
    let currentId = actor.sid;
    if (!currentId) {
      const issued = await this.issueSchoolTokens(actor, client);
      accessToken = issued.accessToken;
      refreshToken = issued.refreshToken;
      currentId = issued.sessionId;
    } else {
      await touchSession(this.prisma, currentId);
    }
    const rows = await listActiveSessions(this.prisma, actor.id);
    return {
      sessions: rows.map((row) => ({
        id: row.id,
        deviceLabel: row.deviceLabel,
        ip: row.ip,
        createdAt: row.createdAt,
        lastSeenAt: row.lastSeenAt,
        current: row.id === currentId,
      })),
      accessToken,
      refreshToken,
    };
  }

  async revokeOneSession(actor: AuthUser, id: string) {
    const revoked = await revokeSession(this.prisma, actor.id, id);
    if (!revoked) {
      throw new NotFoundException('That sign-in was not found');
    }
    return { revoked: true, current: id === actor.sid };
  }

  async revokeOtherDeviceSessions(actor: AuthUser, client?: SessionClient) {
    let currentId = actor.sid;
    let accessToken: string | undefined;
    let refreshToken: string | undefined;
    if (!currentId) {
      const issued = await this.issueSchoolTokens(actor, client);
      accessToken = issued.accessToken;
      refreshToken = issued.refreshToken;
      currentId = issued.sessionId;
    }
    await revokeOtherSessions(this.prisma, actor.id, currentId);
    return { revoked: true, accessToken, refreshToken };
  }

  async logoutSession(actor: AuthUser) {
    if (actor.sid) {
      await revokeSession(this.prisma, actor.id, actor.sid);
    }
    return { loggedOut: true };
  }

  async toSchoolPayload(user: {
    id: string;
    schoolId: string;
    role: AuthUser['role'];
    username: string;
    email: string;
    firstName: string;
    lastName: string;
  }): Promise<AuthUser> {
    const resolved = await this.permissionsService.resolveForUser(user.id);
    return {
      id: user.id,
      schoolId: user.schoolId,
      role: user.role,
      permissions: resolved.permissions,
      roleTemplateSlug: resolved.roleTemplateSlug,
      roleTemplateName: resolved.roleTemplateName,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      scope: 'school',
    };
  }

  async issueSchoolTokens(payload: AuthUser, client?: SessionClient & { sid?: string }) {
    const refreshSecret = this.configService.get<string>(
      'JWT_REFRESH_SECRET',
      'dev-refresh-secret',
    );
    const refreshExpiresIn = Number(
      this.configService.get<string>('JWT_REFRESH_EXPIRY_SECONDS', '604800'),
    );
    const { sid: _existing, ...user } = payload;
    const reuseId =
      client?.sid ??
      (await findRecentSession(
        this.prisma,
        user.id,
        describeDevice(client?.userAgent).slice(0, 80),
      ));
    const sessionId = reuseId ?? newSessionId();
    const tokenBody = { ...user, sid: sessionId };
    const refreshToken = await this.jwtService.signAsync(tokenBody, {
      secret: refreshSecret,
      expiresIn: refreshExpiresIn,
    });
    const accessToken = await this.jwtService.signAsync(tokenBody);
    const expiresAt = new Date(Date.now() + refreshExpiresIn * 1000);
    if (reuseId) {
      await rotateSession(
        this.prisma,
        reuseId,
        hashToken(refreshToken),
        expiresAt,
        client,
      );
    } else {
      await insertSession(this.prisma, {
        id: sessionId,
        userId: user.id,
        schoolId: user.schoolId,
        refreshHash: hashToken(refreshToken),
        expiresAt,
        client,
      });
    }

    const school = await this.prisma.school.findUnique({
      where: { id: payload.schoolId },
      select: {
        id: true,
        name: true,
        slug: true,
        joinCode: true,
        setupComplete: true,
        logoUrl: true,
        primaryColor: true,
        accentColor: true,
        accentDeep: true,
      },
    });

    return {
      accessToken,
      refreshToken,
      sessionId,
      user,
      school: school
        ? {
            id: school.id,
            name: school.name,
            slug: school.slug,
            joinCode: school.joinCode,
            setupComplete: school.setupComplete,
            logoUrl: school.logoUrl,
            primaryColor: school.primaryColor,
            accentColor: school.accentColor,
            accentDeep: school.accentDeep,
          }
        : undefined,
    };
  }
}
