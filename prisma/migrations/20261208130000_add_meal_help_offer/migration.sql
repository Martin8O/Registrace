-- CreateEnum
CREATE TYPE "MealHelpKind" AS ENUM ('PREP', 'COOK');

-- AlterTable
ALTER TABLE "Event" ADD COLUMN     "mealHelpOffer" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ParticipantMealHelp" (
    "id" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "eventMealId" TEXT NOT NULL,
    "kind" "MealHelpKind" NOT NULL,

    CONSTRAINT "ParticipantMealHelp_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ParticipantMealHelp_participantId_eventMealId_kind_key" ON "ParticipantMealHelp"("participantId", "eventMealId", "kind");

-- CreateIndex
CREATE INDEX "ParticipantMealHelp_eventMealId_idx" ON "ParticipantMealHelp"("eventMealId");

-- AddForeignKey
ALTER TABLE "ParticipantMealHelp" ADD CONSTRAINT "ParticipantMealHelp_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "Participant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ParticipantMealHelp" ADD CONSTRAINT "ParticipantMealHelp_eventMealId_fkey" FOREIGN KEY ("eventMealId") REFERENCES "EventMeal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row Level Security, deny-all, like every other table (see the
-- 20260721104500_enable_rls_on_all_tables migration): Prisma bypasses it, the
-- anon key in the browser bundle must not reach this table.
ALTER TABLE "ParticipantMealHelp" ENABLE ROW LEVEL SECURITY;
