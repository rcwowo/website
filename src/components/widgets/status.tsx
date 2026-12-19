import { useState, useEffect } from 'react'
import { watchStatus, type Presence, type Status as Live } from '@/lib/lanyard'

const statusConfig: Record<Presence, { text: string; dotColor: string }> = {
  online: { text: 'Online', dotColor: 'bg-green-500' },
  idle: { text: 'Away', dotColor: 'bg-yellow-400' },
  dnd: { text: 'Busy', dotColor: 'bg-red-400' },
  offline: { text: 'Offline', dotColor: 'bg-muted-foreground/40' },
}

function Status() {
  const [data, setData] = useState<Live | null>(null)

  useEffect(() => watchStatus(setData), [])

  if (!data) {
    return (
      <div className="text-muted-foreground/50 flex items-center gap-3 text-sm">
        <div className="bg-muted h-9 w-9 shrink-0 animate-pulse rounded-full" />
        <div className="flex flex-col gap-1">
          <div className="bg-muted h-3 w-20 animate-pulse rounded" />
          <div className="bg-muted h-2.5 w-14 animate-pulse rounded" />
        </div>
      </div>
    )
  }

  const { presence: status, user, music, other } = data
  const config = statusConfig[status]

  return (
    <div className="flex max-w-full min-w-0 items-center gap-3 text-sm">
      {/* Avatar with status dot */}
      <div className="relative shrink-0">
        <img
          src={user.avatar}
          alt={user.name}
          width={36}
          height={36}
          className="h-9 w-9 rounded-full"
        />
        <span
          className={`border-background absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 ${config.dotColor} ${status !== 'offline' ? 'animate-pulse' : ''}`}
        />
      </div>

      {/* Name + activity */}
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-foreground/80 truncate font-medium">
          {user.name}
        </span>

        {/* Activity line */}
        {status !== 'offline' && other && (
          <span className="text-muted-foreground/60 truncate text-xs">
            {other.detail && <>{other.detail} &mdash; </>}
            <span className="text-muted-foreground">{other.title}</span>
          </span>
        )}
        {status !== 'offline' && music && (
          <span className="text-muted-foreground/60 truncate text-xs">
            Listening to{' '}
            <span className="text-muted-foreground">{music.title}</span>
            {music.detail && <> by {music.detail}</>}
          </span>
        )}
        {(status === 'offline' || (!other && !music)) && (
          <span className="text-muted-foreground/50 text-xs">
            {config.text}
          </span>
        )}
      </div>
    </div>
  )
}

export default Status
