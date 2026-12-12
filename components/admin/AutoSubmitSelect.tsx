'use client'

import type { ComponentProps } from 'react'

// A <select> inside a plain GET filter form that applies itself as soon as a
// value is picked — no separate "search" click for a choice that is the filter.
export default function AutoSubmitSelect(props: ComponentProps<'select'>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />
}
