'use client'

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

// Whether the full editor of a registration holds unsaved changes or is saving —
// shared with the overview's payment switch above it, which must not write the
// registration underneath a draft (the editor would start again from what is
// stored and the draft would be lost without a word).
// `busy` keeps the switch off; `draft` says the reason is unsaved edits.
type EditState = { busy: boolean; draft: boolean; setState: (busy: boolean, draft: boolean) => void }

const Ctx = createContext<EditState>({ busy: false, draft: false, setState: () => {} })

export function RegistrationEditStateProvider({ children }: { children: ReactNode }) {
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState(false)
  const setState = useCallback((nextBusy: boolean, nextDraft: boolean) => {
    setBusy(nextBusy)
    setDraft(nextDraft)
  }, [])
  return <Ctx.Provider value={{ busy, draft, setState }}>{children}</Ctx.Provider>
}

export const useRegistrationEditState = () => useContext(Ctx)
