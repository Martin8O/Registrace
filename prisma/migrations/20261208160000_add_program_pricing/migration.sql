-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "dailyRateEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "programEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "programPayingAges" "AgeCategory"[] DEFAULT ARRAY['AGE_15_PLUS']::"AgeCategory"[];

-- AlterTable
ALTER TABLE "EventDate" ADD COLUMN     "programAfternoonPrice" INTEGER,
ADD COLUMN     "programEveningPrice" INTEGER,
ADD COLUMN     "programMorningPrice" INTEGER;
