-- M65: deleting a lodging type deletes its closures. The default SET NULL would
-- turn a closure of that type ("2 beds out") into a whole-centre closure.
-- The table is new and empty; nothing else changes.

-- DropForeignKey
ALTER TABLE "LodgingClosure" DROP CONSTRAINT "LodgingClosure_unitTypeId_fkey";

-- AddForeignKey
ALTER TABLE "LodgingClosure" ADD CONSTRAINT "LodgingClosure_unitTypeId_fkey" FOREIGN KEY ("unitTypeId") REFERENCES "LodgingUnitType"("id") ON DELETE CASCADE ON UPDATE CASCADE;
