-- M65: year-round accommodation booking ("lodging"). Additive only: new enums
-- and tables, no existing table or row is touched.

-- CreateEnum
CREATE TYPE "LodgingSellMode" AS ENUM ('PER_BED', 'WHOLE_UNIT');

-- CreateEnum
CREATE TYPE "LodgingBookingStatus" AS ENUM ('UNVERIFIED', 'PENDING', 'CONFIRMED', 'REJECTED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "LodgingPaymentStatus" AS ENUM ('UNPAID', 'PAID');

-- CreateTable
CREATE TABLE "CenterLodging" (
    "centerId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "maxNights" INTEGER NOT NULL DEFAULT 14,
    "info_cs" TEXT,
    "info_en" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CenterLodging_pkey" PRIMARY KEY ("centerId")
);

-- CreateTable
CREATE TABLE "LodgingUnitType" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "name_cs" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "description_cs" TEXT,
    "description_en" TEXT,
    "sellMode" "LodgingSellMode" NOT NULL,
    "quantity" INTEGER NOT NULL,
    "maxPersons" INTEGER,
    "priceAdult" INTEGER,
    "priceChild" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LodgingUnitType_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LodgingOccupancyPrice" (
    "id" TEXT NOT NULL,
    "unitTypeId" TEXT NOT NULL,
    "adults" INTEGER NOT NULL,
    "pricePerNight" INTEGER NOT NULL,

    CONSTRAINT "LodgingOccupancyPrice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LodgingClosure" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "unitTypeId" TEXT,
    "fromNight" DATE NOT NULL,
    "toNight" DATE NOT NULL,
    "quantity" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "LodgingClosure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LodgingBooking" (
    "id" TEXT NOT NULL,
    "centerId" TEXT NOT NULL,
    "bookingNumber" TEXT NOT NULL,
    "checkIn" DATE NOT NULL,
    "checkOut" DATE NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "guestNote" TEXT,
    "adminNote" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'cs',
    "status" "LodgingBookingStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "verifyTokenHash" TEXT,
    "verifyExpiresAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "holdExpiresAt" TIMESTAMP(3),
    "decidedAt" TIMESTAMP(3),
    "decidedById" UUID,
    "rejectReason" TEXT,
    "totalPrice" INTEGER NOT NULL,
    "paymentStatus" "LodgingPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "paymentMethod" "PaymentMethod",
    "paidAt" TIMESTAMP(3),
    "expiryNoticeSentAt" TIMESTAMP(3),
    "idempotencyKey" TEXT,
    "ipAddress" TEXT,
    "gdprConsent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "LodgingBooking_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LodgingBookingItem" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "unitTypeId" TEXT NOT NULL,
    "adults" INTEGER NOT NULL,
    "children" INTEGER NOT NULL,
    "pricePerNight" INTEGER NOT NULL,
    "totalPrice" INTEGER NOT NULL,

    CONSTRAINT "LodgingBookingItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LodgingGuest" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "ageCategory" "AgeCategory" NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "LodgingGuest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LodgingNotifyOptOut" (
    "centerId" TEXT NOT NULL,
    "userId" UUID NOT NULL,

    CONSTRAINT "LodgingNotifyOptOut_pkey" PRIMARY KEY ("centerId","userId")
);

-- CreateTable
CREATE TABLE "LodgingCounter" (
    "year" INTEGER NOT NULL,
    "seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "LodgingCounter_pkey" PRIMARY KEY ("year")
);

-- CreateIndex
CREATE INDEX "LodgingUnitType_centerId_idx" ON "LodgingUnitType"("centerId");

-- CreateIndex
CREATE UNIQUE INDEX "LodgingOccupancyPrice_unitTypeId_adults_key" ON "LodgingOccupancyPrice"("unitTypeId", "adults");

-- CreateIndex
CREATE INDEX "LodgingClosure_centerId_fromNight_idx" ON "LodgingClosure"("centerId", "fromNight");

-- CreateIndex
CREATE UNIQUE INDEX "LodgingBooking_bookingNumber_key" ON "LodgingBooking"("bookingNumber");

-- CreateIndex
CREATE UNIQUE INDEX "LodgingBooking_verifyTokenHash_key" ON "LodgingBooking"("verifyTokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "LodgingBooking_idempotencyKey_key" ON "LodgingBooking"("idempotencyKey");

-- CreateIndex
CREATE INDEX "LodgingBooking_centerId_checkIn_idx" ON "LodgingBooking"("centerId", "checkIn");

-- CreateIndex
CREATE INDEX "LodgingBooking_status_holdExpiresAt_idx" ON "LodgingBooking"("status", "holdExpiresAt");

-- CreateIndex
CREATE INDEX "LodgingBooking_email_idx" ON "LodgingBooking"("email");

-- CreateIndex
CREATE INDEX "LodgingBookingItem_bookingId_idx" ON "LodgingBookingItem"("bookingId");

-- CreateIndex
CREATE INDEX "LodgingBookingItem_unitTypeId_idx" ON "LodgingBookingItem"("unitTypeId");

-- CreateIndex
CREATE INDEX "LodgingGuest_bookingId_idx" ON "LodgingGuest"("bookingId");

-- AddForeignKey
ALTER TABLE "CenterLodging" ADD CONSTRAINT "CenterLodging_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingUnitType" ADD CONSTRAINT "LodgingUnitType_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingOccupancyPrice" ADD CONSTRAINT "LodgingOccupancyPrice_unitTypeId_fkey" FOREIGN KEY ("unitTypeId") REFERENCES "LodgingUnitType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingClosure" ADD CONSTRAINT "LodgingClosure_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingClosure" ADD CONSTRAINT "LodgingClosure_unitTypeId_fkey" FOREIGN KEY ("unitTypeId") REFERENCES "LodgingUnitType"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingBooking" ADD CONSTRAINT "LodgingBooking_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingBooking" ADD CONSTRAINT "LodgingBooking_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingBookingItem" ADD CONSTRAINT "LodgingBookingItem_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "LodgingBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingBookingItem" ADD CONSTRAINT "LodgingBookingItem_unitTypeId_fkey" FOREIGN KEY ("unitTypeId") REFERENCES "LodgingUnitType"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingGuest" ADD CONSTRAINT "LodgingGuest_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "LodgingBooking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingNotifyOptOut" ADD CONSTRAINT "LodgingNotifyOptOut_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LodgingNotifyOptOut" ADD CONSTRAINT "LodgingNotifyOptOut_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Row Level Security, deny-all (no policies on purpose): Prisma connects
-- directly and bypasses it; it only shuts the anon key out of these tables.
ALTER TABLE "CenterLodging" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingUnitType" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingOccupancyPrice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingClosure" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingBooking" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingBookingItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingGuest" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingNotifyOptOut" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "LodgingCounter" ENABLE ROW LEVEL SECURITY;
