import { ImageOff, Play } from 'lucide-react'
import { useState } from 'react'
import type { Photo } from './catalog'

type Preview = Pick<Photo, 'thumbnail_url' | 'video_url'>

export function MediaThumbnail({ photo, alt = '' }: { photo: Preview; alt?: string }) {
  const [broken, setBroken] = useState(false)
  return (
    <>
      {broken
        ? <span className="photo-missing"><ImageOff aria-hidden="true" /><span>Preview unavailable</span></span>
        : <img src={photo.thumbnail_url} loading="lazy" decoding="async" alt={alt} onError={() => setBroken(true)} />}
      {photo.video_url && (
        <span className="video-badge" aria-hidden="true">
          <Play size={13} fill="currentColor" /><span>Video</span>
        </span>
      )}
    </>
  )
}
