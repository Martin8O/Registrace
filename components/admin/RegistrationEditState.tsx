'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'

// Whether the full editor of a registration holds unsaved changes or is saving —
// shared with the overview's payment switch above it, which must not write the
// registration underneath a draft (the editor would start again from what is
// stored and the draft would be lost without a word).
type EditState = { busy: boolean; setBusy: (busy: boolean) => void }

const Ctx = createContext<EditState>({ busy: false, setBusy: () => {} })

export function RegistrationEditStateProvider({ children }: { children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  return <Ctx.Provider value={{ busy, setBusy }}>{children}</Ctx.Provider>
}

export const useRegistrationEditState = () => useContext(Ctx)
