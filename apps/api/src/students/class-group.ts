import { StudentRecordStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export type ClassGroupInfo = {
  classGroup: string | null;
  classGroupLeader: string | null;
  isClassGroupLeader: boolean;
};

const EMPTY_GROUP: ClassGroupInfo = {
  classGroup: null,
  classGroupLeader: null,
  isClassGroupLeader: false,
};

type GroupProfile = {
  id: string;
  schoolId: string;
  gradeId: string;
  sectionId: string | null;
  homeroomGroup: string | null;
};

export async function resolveClassGroups(
  prisma: PrismaService,
  profiles: GroupProfile[],
): Promise<Map<string, ClassGroupInfo>> {
  const result = new Map<string, ClassGroupInfo>();
  const grouped = profiles.filter((profile) => profile.homeroomGroup?.trim());

  for (const profile of profiles) {
    if (!profile.homeroomGroup?.trim()) result.set(profile.id, EMPTY_GROUP);
  }
  if (!grouped.length) return result;

  const leaders = await prisma.studentProfile.findMany({
    where: {
      status: StudentRecordStatus.ACTIVE,
      homeroomGroupLeader: true,
      OR: grouped.map((profile) => ({
        schoolId: profile.schoolId,
        gradeId: profile.gradeId,
        sectionId: profile.sectionId,
        homeroomGroup: profile.homeroomGroup!.trim(),
      })),
    },
    select: {
      id: true,
      schoolId: true,
      gradeId: true,
      sectionId: true,
      homeroomGroup: true,
      user: { select: { firstName: true, lastName: true } },
    },
  });

  const leaderByKey = new Map<string, { id: string; name: string }>();
  for (const leader of leaders) {
    const key = groupKey(leader);
    if (leaderByKey.has(key)) continue;
    leaderByKey.set(key, {
      id: leader.id,
      name: `${leader.user.firstName} ${leader.user.lastName}`.trim(),
    });
  }

  for (const profile of grouped) {
    const leader = leaderByKey.get(groupKey(profile));
    result.set(profile.id, {
      classGroup: profile.homeroomGroup!.trim(),
      classGroupLeader: leader?.name ?? null,
      isClassGroupLeader: leader?.id === profile.id,
    });
  }

  return result;
}

function groupKey(profile: GroupProfile) {
  return `${profile.schoolId}|${profile.gradeId}|${profile.sectionId ?? ''}|${profile.homeroomGroup?.trim() ?? ''}`;
}
