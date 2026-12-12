import { notFound, redirect } from 'next/navigation'
import { buildPaymentQr } from '@/lib/payment/qr'
import { getAdminContext } from '@/modules/auth'
import { LodgingForbiddenError, LodgingNotFoundError } from '@/modules/lodging'
import { getLodgingBookingDetail } from '@/modules/lodging/admin'
import LodgingBookingAdmin from '@/components/admin/LodgingBookingAdmin'

// One accommodation request or booking (M65e): its details and what the admin
// can do with it now — confirm, edit (and confirm), reject, cancel, paid, send
// the guest's e-mail again. The new-request e-mail links here.
export default async function AdminLodgingBookingPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>
}) {
  const { locale, id } = await params
  const ctx = await getAdminContext()
  if (!ctx) redirect(`/${locale}/admin/login`)
  let booking
  try {
    booking = await getLodgingBookingDetail(id, ctx)
  } catch (err) {
    if (err instanceof LodgingNotFoundError || err instanceof LodgingForbiddenError) notFound()
    throw err
  }
  // The payment QR code ("QR Platba"): the centre's account, the booking's price,
  // its number as the variable symbol — only while there is something to pay.
  const payable = (booking.status === 'PENDING' || booking.status === 'CONFIRMED') && !booking.paid
  const qr = payable
    ? await buildPaymentQr({
        account: booking.paymentAccount,
        amount: booking.totalPrice,
        variableSymbol: booking.bookingNumber,
        message: `Ubytovani ${booking.center.name_cs} ${booking.bookingNumber}`,
      })
    : null
  return <LodgingBookingAdmin booking={booking} qr={qr} />
}
