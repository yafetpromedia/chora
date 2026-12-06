import { FinanceService } from './finance.service';

describe('payment reminders', () => {
  it('quotes the amount still available and skips a fully reserved fee', async () => {
    const notifications: Array<{ schoolId: string; parentId: string; body: string }> = [];
    const prisma = {
      studentFee: {
        findMany: async ({ where }: { where: { schoolId: string } }) => {
          expect(where.schoolId).toBe('sch');
          return [
            {
              id: 'open',
              amountDueCents: 10_000,
              paidAmountCents: 2_000,
              studentProfileId: 'stu',
              studentProfile: {
                parents: [{ parentId: 'par' }],
                user: { firstName: 'Liya', lastName: 'Bekele' },
              },
              feeType: { name: 'Tuition' },
            },
            {
              id: 'held',
              amountDueCents: 5_000,
              paidAmountCents: 0,
              studentProfileId: 'stu2',
              studentProfile: {
                parents: [{ parentId: 'par2' }],
                user: { firstName: 'Noah', lastName: 'Tesfaye' },
              },
              feeType: { name: 'Transport' },
            },
          ];
        },
      },
      paymentFeeHold: {
        findMany: async ({ where }: { where: { schoolId: string } }) => {
          expect(where.schoolId).toBe('sch');
          return [
            { studentFeeId: 'open', amountCents: 3_000 },
            { studentFeeId: 'held', amountCents: 5_000 },
          ];
        },
      },
      parentNotification: {
        createMany: async ({
          data,
        }: {
          data: Array<{ schoolId: string; parentId: string; body: string }>;
        }) => {
          notifications.push(...data);
          return { count: data.length };
        },
      },
    };
    const service = new FinanceService(prisma as never, {} as never, {} as never);
    const result = await service.sendReminders('sch', 3);

    expect(result.remindersSent).toBe(1);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ schoolId: 'sch', parentId: 'par' });
    expect(notifications[0].body).toContain('50');
    expect(notifications[0].body).not.toContain('80');
  });
});