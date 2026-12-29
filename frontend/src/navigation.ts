import { useEffect, useRef, useState } from 'react'

export type ChangeQuery = (changes: Record<string, string | null>) => void

let unsavedForms = 0

export function confirmDiscard(message: string) {
  return !unsavedForms || window.confirm(message)
}

export function useUnsavedChanges(dirty: boolean, onChange?: (dirty: boolean) => void) {
  useEffect(() => {
    if (!dirty) return
    unsavedForms += 1
    onChange?.(true)
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => {
      unsavedForms -= 1
      onChange?.(false)
      window.removeEventListener('beforeunload', warn)
    }
  }, [dirty, onChange])
}

export function useQueryParams() {
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search))
  const step = useRef<number>(window.history.state?.pinFrameStep ?? 0)
  useEffect(() => {
    const history = window.history
    if (history.state?.pinFrameStep == null) {
      history.replaceState({ ...history.state, pinFrameStep: step.current }, '')
    }
    function sync(event: PopStateEvent) {
      const next = new URLSearchParams(window.location.search)
      // Native links such as #app-content also add a history entry.
      const target = event.state?.pinFrameStep ?? step.current + 1
      if (next.toString() !== params.toString() &&
          !confirmDiscard('Discard unsaved changes and leave this page?')) {
        // popstate fires after traversal. Return to the editor without dropping either entry.
        history.go(step.current - target)
        return
      }
      step.current = target
      setParams(next)
    }
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [params])

  function navigate(next: URLSearchParams) {
    const query = next.toString()
    if (query === new URLSearchParams(window.location.search).toString()) return
    step.current += 1
    window.history.pushState({ pinFrameStep: step.current }, '', query ? `?${query}` : window.location.pathname)
    setParams(next)
  }

  const change: ChangeQuery = (changes) => {
    const next = new URLSearchParams(window.location.search)
    Object.entries(changes).forEach(([key, value]) => {
      if (value === null) next.delete(key)
      else next.set(key, value)
    })
    navigate(next)
  }
  return { params, change, navigate }
}

export function pageNumber(params: URLSearchParams, key = 'page') {
  const number = Number(params.get(key))
  return Number.isSafeInteger(number) && number > 0 ? number : 1
}
