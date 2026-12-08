-- CreateEnum
CREATE TYPE "MealDeadlineMode" AS ENUM ('SINGLE', 'PER_DAY', 'RELATIVE');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "mealDeadlineDaysBefore" INTEGER,
ADD COLUMN     "mealDeadlineMode" "MealDeadlineMode" NOT NULL DEFAULT 'SINGLE',
ADD COLUMN     "mealDeadlineTime" TEXT;

-- AlterTable
ALTER TABLE "EventDate" ADD COLUMN     "mealDeadline" TIMESTAMP(3);
