-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "doorPinEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "EventDate" ADD COLUMN     "doorPin" TEXT;
