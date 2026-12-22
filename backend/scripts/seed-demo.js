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
  date.setUTCHours(hour - 6, 30, 0, 0); // hour is IST: hour:00 IST = (hour-6):30 UTC
  return date;
};
const randomPassword = () => `${crypto.randomBytes(9).toString("base64url")}9a!`;

const ORGANIZATION_NAME = "Pulse Live Events";
const CUSTOMER_EMAIL = "demo.customer@example.com";
const OWNER_EMAIL = "demo.organiser@example.com";
const ADMIN_EMAIL = "demo.admin@example.com";
const IDS = {
  customer: "00000000-0000-4000-8000-0000000de001",
  owner: "00000000-0000-4000-8000-0000000de002",
  admin: "00000000-0000-4000-8000-0000000de003",
  organization: "00000000-0000-4000-8000-0000000de010",
};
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

// Anyone can register the demo emails or org name on the live site before this
// runs, so demo rows are identified by fixed IDs that the API never generates
// (it always makes random UUIDs). A name or email held by any other ID aborts
// the run instead of handing a stranger's account or org a role.
// A re-run also logs out the account's sessions and clears pending tokens.
const upsertUser = async (id, email, name, plainPassword, role) => {
  const password = await hashPassword(plainPassword);
  const data = {
    email,
    password,
    role,
    isVerified: true,
    verifyToken: null,
    verifyTokenExpires: null,
    resetPasswordToken: null,
    resetPasswordExpires: null,
  };
  const [user] = await prisma.$transaction([
    prisma.user.upsert({ where: { id }, update: data, create: { id, name, ...data } }),
    prisma.refreshToken.updateMany({
      where: { userId: id, revoked: false },
      data: { revoked: true, revokedAt: new Date() },
    }),
  ]);
  return user;
};

const main = async () => {
  const host = (process.env.DATABASE_URL || "").split("@")[1]?.split("/")[0];
  if (!host) throw new Error("DATABASE_URL is not set");
  console.log(`Seeding demo data into ${host}`);

  const passwords = { customer: randomPassword(), owner: randomPassword(), admin: randomPassword() };
  const nameHolder = await prisma.organization.findUnique({
    where: { name: ORGANIZATION_NAME },
    select: { id: true },
  });
  if (nameHolder && nameHolder.id !== IDS.organization) {
    throw new Error(`Organization "${ORGANIZATION_NAME}" is registered by someone else; refusing to reuse it`);
  }
  // Check every email before writing anything, so an abort leaves no partial run.
  for (const [id, email] of [[IDS.customer, CUSTOMER_EMAIL], [IDS.owner, OWNER_EMAIL], [IDS.admin, ADMIN_EMAIL]]) {
    const holder = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (holder && holder.id !== id) throw new Error(`${email} is registered by someone else; refusing to reuse it`);
  }

  await upsertUser(IDS.customer, CUSTOMER_EMAIL, "Aarav Sharma", passwords.customer, "customer");
  const owner = await upsertUser(IDS.owner, OWNER_EMAIL, "Priya Nair", passwords.owner, "customer");
  await upsertUser(IDS.admin, ADMIN_EMAIL, "Platform Admin", passwords.admin, "platformAdmin");

  const organization = await prisma.organization.upsert({
    where: { id: IDS.organization },
    update: { name: ORGANIZATION_NAME },
    create: { id: IDS.organization, name: ORGANIZATION_NAME, primaryColor: "#7c3aed" },
  });
  // Reset access to a known state: the demo organiser is the only member and no
  // invites are outstanding, whatever was added while the passwords were in use.
  await prisma.$transaction([
    prisma.organizationMember.deleteMany({
      where: { organizationId: organization.id, userId: { not: owner.id } },
    }),
    prisma.invite.deleteMany({ where: { organizationId: organization.id } }),
    prisma.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } },
      update: { role: "owner" },
      create: { organizationId: organization.id, userId: owner.id, role: "owner" },
    }),
  ]);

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
  console.log(`  Customer  : ${CUSTOMER_EMAIL}  / ${passwords.customer}`);
  console.log(`  Organiser : ${OWNER_EMAIL} / ${passwords.owner}`);
  console.log(`  Admin     : ${ADMIN_EMAIL}     / ${passwords.admin}\n`);
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
