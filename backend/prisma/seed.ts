// Seeds: 3 services, 8 providers (with their service mappings), quota of 10
// and the persistent rotation cursors. Idempotent — safe to run repeatedly.
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { SERVICES, PROVIDERS, ALLOCATION_RULES } from "../src/lib/constants";

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

async function main() {
  // Services
  for (const s of SERVICES) {
    await prisma.service.upsert({
      where: { code: s.code },
      update: { name: s.name, description: s.description },
      create: { code: s.code, name: s.name, description: s.description },
    });
  }

  // Providers + service mappings
  for (const p of PROVIDERS) {
    const provider = await prisma.provider.upsert({
      where: { code: p.code },
      update: { name: p.name, email: p.email },
      create: {
        code: p.code,
        name: p.name,
        email: p.email,
        isActive: true,
        monthlyQuota: 10,
        subscriptionStatus: "ACTIVE",
      },
    });

    for (const serviceCode of p.services) {
      const service = await prisma.service.findUniqueOrThrow({ where: { code: serviceCode } });
      await prisma.providerService.upsert({
        where: { providerId_serviceId: { providerId: provider.id, serviceId: service.id } },
        update: {},
        create: { providerId: provider.id, serviceId: service.id },
      });
    }
  }

  // Rotation cursors for the three "remaining provider" pools
  for (const rule of Object.values(ALLOCATION_RULES)) {
    await prisma.rotationCursor.upsert({
      where: { poolKey: rule.poolKey },
      update: {},
      create: { poolKey: rule.poolKey, cursor: 0 },
    });
  }

  const [services, providers, cursors] = await Promise.all([
    prisma.service.count(),
    prisma.provider.count(),
    prisma.rotationCursor.count(),
  ]);
  console.log(`Seed complete: ${services} services, ${providers} providers, ${cursors} rotation cursors.`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
