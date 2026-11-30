/**
 * Dev seed: 1 klub, 2 zona, 5 PC, tariflar va klub egasi (login/parol .env'dan).
 * Qayta ishga tushirish xavfsiz (upsert).
 */
import { PrismaClient, StaffRole } from '@prisma/client';
import { sumToTiyin } from '@clubpass/shared';
import { hashPassword } from '../src/auth/password';
import { hashAgentKey } from '../src/realtime/agent-key';

const prisma = new PrismaClient();

const SEED_CLUB_ID = '00000000-0000-4000-8000-000000000001';

const devAgentKey = (pcNumber: number) => 'dev-agent-pc-' + pcNumber;

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') throw new Error("Seed prod'da ishlatilmaydi");
  const login = process.env.SEED_OWNER_LOGIN ?? 'owner';
  const password = process.env.SEED_OWNER_PASSWORD;
  if (!password || password.length < 8) {
    throw new Error("SEED_OWNER_PASSWORD .env'da kamida 8 belgi bo'lishi kerak");
  }

  const owner = await prisma.user.upsert({
    where: { login },
    update: {},
    create: { login, passwordHash: await hashPassword(password), firstName: 'Klub egasi' },
  });

  const club = await prisma.club.upsert({
    where: { id: SEED_CLUB_ID },
    update: {},
    create: {
      id: SEED_CLUB_ID,
      name: 'Cyber Arena',
      address: "Toshkent, Amir Temur ko'chasi 1",
      ownerId: owner.id,
      commissionBps: 700,
    },
  });

  await prisma.staff.upsert({
    where: { clubId_userId: { clubId: club.id, userId: owner.id } },
    update: {},
    create: { clubId: club.id, userId: owner.id, role: StaffRole.OWNER },
  });

  const zones = [
    { name: 'Standart', price: 10_000, pcs: [1, 2, 3] },
    { name: 'VIP', price: 18_000, pcs: [4, 5] },
  ];

  for (const z of zones) {
    const zone = await prisma.zone.upsert({
      where: { clubId_name: { clubId: club.id, name: z.name } },
      update: {},
      create: { clubId: club.id, name: z.name },
    });

    const hasTariff = await prisma.tariff.count({ where: { zoneId: zone.id } });
    if (hasTariff === 0) {
      await prisma.tariff.createMany({
        data: [
          { zoneId: zone.id, name: 'Kunduzgi', pricePerHour: sumToTiyin(z.price) },
          {
            zoneId: zone.id,
            name: 'Tungi',
            pricePerHour: sumToTiyin(Math.round(z.price * 0.7)),
            activeFromMin: 22 * 60,
            activeToMin: 8 * 60,
            nightPackagePrice: sumToTiyin(z.price * 5),
          },
        ],
      });
    }

    for (const number of z.pcs) {
      // Faqat dev: soxta agent uchun ma'lum kalit (dev-agent-pc-<raqam>). Prod'da admin paneldan olinadi.
      const agentKeyHash = hashAgentKey(devAgentKey(number));
      await prisma.pc.upsert({
        where: { clubId_number: { clubId: club.id, number } },
        update: {},
        create: { clubId: club.id, zoneId: zone.id, number, agentKeyHash },
      });
      await prisma.pc.updateMany({
        where: { clubId: club.id, number, agentKeyHash: null },
        data: { agentKeyHash },
      });
    }
  }

  console.log("Seed tayyor: klub '" + club.name + "', egasi login: " + login);
  console.log('Soxta agent kalitlari: dev-agent-pc-1 ... dev-agent-pc-5');
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
