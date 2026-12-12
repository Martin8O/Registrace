-- The payment account belongs to the centre (events and accommodation alike),
-- not to its accommodation settings: move it, keeping any value already entered.
ALTER TABLE "Center" ADD COLUMN "paymentAccount" TEXT;

UPDATE "Center" AS c
SET "paymentAccount" = l."paymentAccount"
FROM "CenterLodging" AS l
WHERE l."centerId" = c."id" AND l."paymentAccount" IS NOT NULL;

ALTER TABLE "CenterLodging" DROP COLUMN "paymentAccount";
