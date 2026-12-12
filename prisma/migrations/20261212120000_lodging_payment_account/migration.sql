-- The centre account a booking's payment QR code pays into (nullable: no transfers).
ALTER TABLE "CenterLodging" ADD COLUMN "paymentAccount" TEXT;
