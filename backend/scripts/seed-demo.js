// Fills a deployed database with a realistic demo: one organiser, five
// published events with several ticket tiers, a demo customer and a platform
// admin. Every run sets fresh random passwords and prints them once, so no
// guessable login ever exists on the live site. Safe to re-run: rows are reused.
//
//   DATABASE_URL="<neon direct url>" npm run seed:demo
require("dotenv").config({ quiet: true });
const crypto = require("node:crypto");
const prisma = require("../src/config/prisma.js");
const { hashPassword } = require("../src/utils/auth.utils.js");

const DAY = 24 * 60 * 60 * 1000;
const daysFromNow = (days, hour = 19) => {
  const date = new Date(Date.now() + days * DAY);
  date.setUTCHours(hour - 5, 30, 0, 0); // hour is IST (UTC+5:30)
  return date;
};
const randomPassword = () => `${crypto.randomBytes(9).toString("base64url")}9a!`;

const ORGANIZATION_NAME = "Pulse Live Events";
const EVENTS = [
  {
    title: "Sunburn Arena: Indie Night",
    venue: "NSCI Dome, Mumbai",
    description: "An evening of India's best indie bands across two stages. Gates open at 5 PM.",
    days: 12,
    tiers: [
      { name: "General Admission", priceMinor: 99900, quantityTotal: 500 },
      { name: "Fan Pit", priceMinor: 249900, quantityTotal: 120 },
      // Sales window already closed: shows the "sales ended" state.
      { name: "Early Bird", priceMinor: 69900, quantityTotal: 100, salesEnd: -2 },
    ],
  },
  {
    title: "Stand-up Saturday",
    venue: "The Habitat, Pune",
    description: "Four comics, one mic, ninety minutes. 16+ only.",
    days: 5,
    hour: 20,
    tiers: [
      { name: "Standard", priceMinor: 49900, quantityTotal: 150 },
      { name: "Front Row", priceMinor: 89900, quantityTotal: 20 },
    ],
  },
  {
    title: "Bengaluru Tech Summit Meetup",
    venue: "KTPO Convention Centre, Bengaluru",
    description: "Talks on backend scaling, payments and AI in production, followed by networking.",
    days: 20,
    hour: 10,
    tiers: [
      { name: "Student", priceMinor: 19900, quantityTotal: 200 },
      { name: "Professional", priceMinor: 79900, quantityTotal: 300 },
    ],
  },
  {
    title: "Jazz by the Lake",
    venue: "Ulsoor Lake Amphitheatre, Bengaluru",
    description: "An open-air jazz evening with food stalls. Bring a blanket.",
    days: 33,
    hour: 18,
    tiers: [{ name: "Lawn", priceMinor: 59900, quantityTotal: 400 }],
  },
  {
    title: "Startup Founders Mixer",
    venue: "91springboard, Delhi",
    description: "Small-room evening for early-stage founders and angel investors.",
    days: 9,
    tiers: [
      // Opens in a few days: shows the "sales not started" state.
      { name: "Founder Pass", priceMinor: 29900, quantityTotal: 60, salesStart: 3 },
    ],
  },
];

const upsertUser = async (email, name, plainPassword, role = "customer") => {
  const password = await hashPassword(plainPassword);
  return prisma.user.upsert({
    where: { email },
    update: { password, role, isVerified: true },
    create: { email, name, password, role, isVerified: true },
  });
};

const main = async () => {
  const host = (process.env.DATABASE_URL || "").split("@")[1]?.split("/")[0];
  if (!host) throw new Error("DATABASE_URL is not set");
  console.log(`Seeding demo data into ${host}`);

  const passwords = { customer: randomPassword(), owner: randomPassword(), admin: randomPassword() };
  await upsertUser("demo.customer@example.com", "Aarav Sharma", passwords.customer);
  const owner = await upsertUser("demo.organiser@example.com", "Priya Nair", passwords.owner);
  await upsertUser("demo.admin@example.com", "Platform Admin", passwords.admin, "platformAdmin");

  const organization = await prisma.organization.upsert({
    where: { name: ORGANIZATION_NAME },
    update: {},
    create: { name: ORGANIZATION_NAME, primaryColor: "#7c3aed" },
  });
  await prisma.organizationMember.upsert({
    where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
    update: { role: "owner" },
    create: { organizationId: organization.id, userId: owner.id, role: "owner" },
  });

  for (const spec of EVENTS) {
    const eventData = {
      status: "PUBLISHED",
      venue: spec.venue,
      description: spec.description,
      startDate: daysFromNow(spec.days, spec.hour),
      endDate: daysFromNow(spec.days, (spec.hour ?? 19) + 3),
    };
    const existing = await prisma.event.findFirst({
      where: { organizationId: organization.id, title: spec.title },
    });
    const event = existing
      ? await prisma.event.update({ where: { id: existing.id }, data: eventData })
      : await prisma.event.create({
          data: { ...eventData, title: spec.title, organizationId: organization.id },
        });

    for (const tier of spec.tiers) {
      const tierData = {
        priceMinor: tier.priceMinor,
        quantityTotal: tier.quantityTotal,
        salesStart: tier.salesStart ? daysFromNow(tier.salesStart, 10) : null,
        salesEnd: tier.salesEnd ? daysFromNow(tier.salesEnd, 23) : null,
      };
      const existingTier = await prisma.ticketTier.findFirst({
        where: { eventId: event.id, name: tier.name },
      });
      if (existingTier) {
        await prisma.ticketTier.update({ where: { id: existingTier.id }, data: tierData });
      } else {
        await prisma.ticketTier.create({
          data: { ...tierData, name: tier.name, eventId: event.id, organizationId: organization.id },
        });
      }
    }
    console.log(`  event: ${spec.title}`);
  }

  console.log("\nDemo logins (new passwords every run; save them now):\n");
  console.log(`  Customer  : demo.customer@example.com  / ${passwords.customer}`);
  console.log(`  Organiser : demo.organiser@example.com / ${passwords.owner}`);
  console.log(`  Admin     : demo.admin@example.com     / ${passwords.admin}\n`);
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
