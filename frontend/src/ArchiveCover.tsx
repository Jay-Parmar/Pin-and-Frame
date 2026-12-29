import { MapPin } from 'lucide-react'
import { useState } from 'react'
import type { ReactNode } from 'react'

export function ArchiveCover({ src, fallback }: { src?: string | null; fallback?: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null)
  if (!src || failed === src) return fallback ?? <MapPin size={17} aria-hidden="true" />
  return <img src={src} alt="" decoding="async" loading="lazy" onError={() => setFailed(src)} />
}

export function searchWords(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLocaleLowerCase()
}
