-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'CARD');

-- AlterTable
ALTER TABLE "Registration" ADD COLUMN     "paymentMethod" "PaymentMethod";
