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

  // Dev: har bir rolni sinash uchun xodimlar (parol — egasiniki bilan bir xil)
  const devStaff: [string, string, StaffRole][] = [
    ['admin', 'Administrator', StaffRole.ADMIN],
    ['kassir', 'Kassir', StaffRole.CASHIER],
  ];
  for (const [staffLogin, firstName, role] of devStaff) {
    const user = await prisma.user.upsert({
      where: { login: staffLogin },
      update: {},
      create: { login: staffLogin, passwordHash: await hashPassword(password), firstName },
    });
    await prisma.staff.upsert({
      where: { clubId_userId: { clubId: club.id, userId: user.id } },
      update: {},
      create: { clubId: club.id, userId: user.id, role },
    });
  }

  // Dev platforma super admini (klubga bog'lanmagan): login `super`, parol o'sha
  await prisma.user.upsert({
    where: { login: 'super' },
    update: { isSuperAdmin: true },
    create: {
      login: 'super',
      passwordHash: await hashPassword(password),
      firstName: 'Super admin',
      isSuperAdmin: true,
    },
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
          },
        ],
      });
    }

    const hasPackage = await prisma.package.count({ where: { zoneId: zone.id } });
    if (hasPackage === 0) {
      await prisma.package.createMany({
        data: [
          // 3 soat — 2,5 soat narxida
          {
            zoneId: zone.id,
            name: '3 soat',
            price: sumToTiyin(Math.round(z.price * 2.5)),
            durationMin: 180,
            sortOrder: 1,
          },
          // Tungi: 22:00–02:00 orasida boshlanadi, 08:00 da tugaydi
          {
            zoneId: zone.id,
            name: 'Tungi (08:00 gacha)',
            price: sumToTiyin(z.price * 5),
            endsAtMin: 8 * 60,
            availableFromMin: 22 * 60,
            availableToMin: 2 * 60,
            sortOrder: 2,
          },
        ],
      });
    }

    for (const number of z.pcs) {
      // Faqat dev: soxta agent uchun ma'lum kalit (dev-agent-pc-<raqam>). Prod'da admin paneldan olinadi.
      const agentKeyHash = hashAgentKey(devAgentKey(number));
      const exists = await prisma.pc.findFirst({
        where: { clubId: club.id, number, archivedAt: null },
      });
      if (!exists) {
        await prisma.pc.create({
          data: { clubId: club.id, zoneId: zone.id, number, agentKeyHash },
        });
      }
      await prisma.pc.updateMany({
        where: { clubId: club.id, number, archivedAt: null, agentKeyHash: null },
        data: { agentKeyHash },
      });
    }
  }

  // Dev: launcher o'yinlari va bar menyusi (namunaviy)
  const games: [string, string, string][] = [
    [
      'Counter-Strike 2',
      'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Counter-Strike Global Offensive\\game\\bin\\win64\\cs2.exe',
      'Shooter',
    ],
    [
      'Dota 2',
      'C:\\Program Files (x86)\\Steam\\steamapps\\common\\dota 2 beta\\game\\bin\\win64\\dota2.exe',
      'MOBA',
    ],
    ['Bloknot (sinov)', 'C:\\Windows\\System32\\notepad.exe', 'Dasturlar'],
    ['Google Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'Internet'],
    ['Steam', 'C:\\Program Files (x86)\\Steam\\steam.exe', 'Internet'],
    [
      'Microsoft Edge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'Internet',
    ],
  ];
  for (const [i, [name, exePath, groupName]] of games.entries()) {
    await prisma.game.upsert({
      where: { clubId_name: { clubId: club.id, name } },
      update: {},
      create: { clubId: club.id, name, exePath, groupName, sortOrder: i },
    });
    // Oldin guruhsiz yaratilganlarga guruh beriladi (qo'lda o'zgartirilgani tegilmaydi)
    await prisma.game.updateMany({
      where: { clubId: club.id, name, groupName: null },
      data: { groupName },
    });
  }
  const menu: Record<string, [string, bigint][]> = {
    Ichimliklar: [
      ['Coca-Cola 0.5', 1_200_000n],
      ['Suv 0.5', 500_000n],
      ['Energetik', 1_800_000n],
    ],
    Gazaklar: [
      ['Chips', 800_000n],
      ['Hot-dog', 2_000_000n],
    ],
  };
  for (const [ci, [catName, items]] of Object.entries(menu).entries()) {
    const cat = await prisma.menuCategory.upsert({
      where: { clubId_name: { clubId: club.id, name: catName } },
      update: {},
      create: { clubId: club.id, name: catName, sortOrder: ci },
    });
    if ((await prisma.menuItem.count({ where: { categoryId: cat.id } })) === 0) {
      await prisma.menuItem.createMany({
        data: items.map(([name, price], i) => ({
          clubId: club.id,
          categoryId: cat.id,
          name,
          price,
          sortOrder: i,
        })),
      });
    }
  }

  console.log("Seed tayyor: klub '" + club.name + "', egasi login: " + login);
  console.log('Dev xodimlar: admin (ADMIN), kassir (CASHIER) — parol egasiniki bilan bir xil');
  console.log('Soxta agent kalitlari: dev-agent-pc-1 ... dev-agent-pc-5');
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
