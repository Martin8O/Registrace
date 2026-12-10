import { notFound, redirect } from 'next/navigation'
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
  return <LodgingBookingAdmin booking={booking} />
}
