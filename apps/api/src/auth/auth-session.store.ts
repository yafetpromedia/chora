import { createHash, randomBytes } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type SessionClient = {
  userAgent?: string;
  ip?: string;
};

type SessionRow = {
  id: string;
  userId: string;
  deviceLabel: string;
  ip: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  refreshHash: string;
};

const TOUCH_MS = 5 * 60 * 1000;

export function newSessionId() {
  return `ses_${randomBytes(12).toString('hex')}`;
}

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function describeDevice(userAgent?: string) {
  const agent = userAgent ?? '';
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /Chrome\//.test(agent)
      ? 'Chrome'
      : /Firefox\//.test(agent)
        ? 'Firefox'
        : /Safari\//.test(agent)
          ? 'Safari'
          : 'Browser';
  const os = /iPhone/.test(agent)
    ? 'iPhone'
    : /iPad/.test(agent)
      ? 'iPad'
      : /Android/.test(agent)
        ? 'Android'
        : /Windows/.test(agent)
          ? 'Windows'
          : /Mac OS/.test(agent)
            ? 'Mac'
            : /Linux/.test(agent)
              ? 'Linux'
              : 'Unknown device';
  return `${browser} on ${os}`;
}

function clientBits(client?: SessionClient) {
  return {
    userAgent: client?.userAgent?.slice(0, 500) ?? null,
    ip: client?.ip?.slice(0, 64) ?? null,
    deviceLabel: describeDevice(client?.userAgent).slice(0, 80),
  };
}

export async function findRecentSession(
  prisma: PrismaService,
  userId: string,
  deviceLabel: string,
) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT "id"
    FROM "AuthSession"
    WHERE "userId" = ${userId}
      AND "deviceLabel" = ${deviceLabel}
      AND "revokedAt" IS NULL
      AND "expiresAt" > NOW()
      AND "createdAt" > NOW() - INTERVAL '20 seconds'
    ORDER BY "createdAt" DESC
    LIMIT 1
  `);
  return rows[0]?.id ?? null;
}

export async function insertSession(
  prisma: PrismaService,
  row: {
    id: string;
    userId: string;
    schoolId: string;
    refreshHash: string;
    expiresAt: Date;
    client?: SessionClient;
  },
) {
  const bits = clientBits(row.client);
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO "AuthSession"
      ("id", "userId", "schoolId", "refreshHash", "userAgent", "ip", "deviceLabel", "createdAt", "lastSeenAt", "expiresAt")
    VALUES
      (${row.id}, ${row.userId}, ${row.schoolId}, ${row.refreshHash}, ${bits.userAgent}, ${bits.ip}, ${bits.deviceLabel}, NOW(), NOW(), ${row.expiresAt})
  `);
}

export async function rotateSession(
  prisma: PrismaService,
  id: string,
  refreshHash: string,
  expiresAt: Date,
  client?: SessionClient,
) {
  const bits = clientBits(client);
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "AuthSession"
    SET "refreshHash" = ${refreshHash},
        "expiresAt" = ${expiresAt},
        "lastSeenAt" = NOW(),
        "userAgent" = COALESCE(${bits.userAgent}, "userAgent"),
        "ip" = COALESCE(${bits.ip}, "ip"),
        "deviceLabel" = ${bits.deviceLabel}
    WHERE "id" = ${id} AND "revokedAt" IS NULL
  `);
}

export async function findSession(prisma: PrismaService, id: string) {
  const rows = await prisma.$queryRaw<SessionRow[]>(Prisma.sql`
    SELECT "id", "userId", "deviceLabel", "ip", "createdAt", "lastSeenAt", "expiresAt", "revokedAt", "refreshHash"
    FROM "AuthSession"
    WHERE "id" = ${id}
    LIMIT 1
  `);
  return rows[0] ?? null;
}

export function sessionIsActive(row: SessionRow, userId: string) {
  return (
    row.userId === userId &&
    !row.revokedAt &&
    row.expiresAt.getTime() > Date.now()
  );
}

export async function touchSession(prisma: PrismaService, id: string) {
  const row = await findSession(prisma, id);
  if (!row || row.revokedAt) return;
  if (Date.now() - row.lastSeenAt.getTime() < TOUCH_MS) return;
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "AuthSession" SET "lastSeenAt" = NOW() WHERE "id" = ${id} AND "revokedAt" IS NULL
  `);
}

export async function listActiveSessions(prisma: PrismaService, userId: string) {
  return prisma.$queryRaw<
    Array<{
      id: string;
      deviceLabel: string;
      ip: string | null;
      createdAt: Date;
      lastSeenAt: Date;
    }>
  >(Prisma.sql`
    SELECT "id", "deviceLabel", "ip", "createdAt", "lastSeenAt"
    FROM "AuthSession"
    WHERE "userId" = ${userId}
      AND "revokedAt" IS NULL
      AND "expiresAt" > NOW()
    ORDER BY "lastSeenAt" DESC
  `);
}

export async function revokeSession(
  prisma: PrismaService,
  userId: string,
  id: string,
) {
  const result = await prisma.$executeRaw(Prisma.sql`
    UPDATE "AuthSession"
    SET "revokedAt" = NOW()
    WHERE "id" = ${id} AND "userId" = ${userId} AND "revokedAt" IS NULL
  `);
  return result > 0;
}

export async function revokeOtherSessions(
  prisma: PrismaService,
  userId: string,
  keepId?: string,
) {
  if (keepId) {
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "AuthSession"
      SET "revokedAt" = NOW()
      WHERE "userId" = ${userId} AND "id" <> ${keepId} AND "revokedAt" IS NULL
    `);
    return;
  }
  await prisma.$executeRaw(Prisma.sql`
    UPDATE "AuthSession"
    SET "revokedAt" = NOW()
    WHERE "userId" = ${userId} AND "revokedAt" IS NULL
  `);
}
