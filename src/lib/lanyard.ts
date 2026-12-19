import { DISCORD_USER_ID } from '@/consts'

export type Presence = 'online' | 'idle' | 'dnd' | 'offline'

export type Activity = {
  id: string
  icon: 'music' | 'game' | 'code' | 'live' | 'watch'
  headline: string
  title: string
  detail: string
  music: boolean
}

export type Activities = Record<'music' | 'other', Activity | null>

export type User = { name: string; avatar: string }

export type Status = Activities & { presence: Presence; user: User }

type LanyardActivity = {
  type: number
  name: string
  state?: string
  details?: string
}

type LanyardData = {
  discord_status: Presence
  activities: LanyardActivity[]
  spotify: {
    song: string | null
    artist: string | null
  } | null
  discord_user: {
    id: string
    username: string
    avatar: string
    global_name?: string
    display_name?: string
  }
}

const SETTLE_MS = 4000
const SOCKET_URL = 'wss://api.lanyard.rest/socket'
const EDITORS =
  /^(visual studio|vs ?code|vscodium|code$|cursor|zed|neovim|vim|jetbrains|intellij|webstorm|sublime)/i

const KINDS: Record<number, Pick<Activity, 'icon' | 'headline'>> = {
  0: { icon: 'game', headline: 'IN GAME' },
  1: { icon: 'live', headline: 'LIVE NOW' },
  3: { icon: 'watch', headline: 'WATCHING' },
  5: { icon: 'game', headline: 'COMPETING IN' },
}

function tidyTitle(title: string) {
  return title
    .replace(/\s+[([](?:feat|ft|featuring)\b\.?[^)\]]*[)\]]/i, '')
    .replace(/\s+-\s+[^-]*remaster[^-]*$/i, '')
    .trim()
}

function musicActivity(song: string, artist: string): Activity {
  return {
    id: `music:${song}:${artist}`,
    icon: 'music',
    headline: 'NOW PLAYING',
    title: tidyTitle(song),
    detail: artist.replace(/;\s*/g, ', '),
    music: true,
  }
}

function otherActivity(current: LanyardActivity): Activity {
  const coding = current.type === 0 && EDITORS.test(current.name)
  const kind = coding
    ? ({ icon: 'code', headline: 'CODING' } as const)
    : KINDS[current.type]
  const media = current.type === 1 || current.type === 3
  const title = (media && current.details) || current.name
  return {
    ...kind,
    id: `${current.type}:${title}`,
    title,
    detail: (media ? current.state : current.details || current.state) ?? '',
    music: false,
  }
}

function findMusic({ activities, spotify }: LanyardData) {
  if (spotify?.song) return musicActivity(spotify.song, spotify.artist ?? '')
  const music = activities.find((a) => a.type === 2)
  return music
    ? musicActivity(music.details || music.name, music.state ?? '')
    : null
}

function findOther({ activities }: LanyardData) {
  const other = activities.find((a) => KINDS[a.type])
  return other ? otherActivity(other) : null
}

function toStatus(data: LanyardData): Status {
  const { id, avatar, display_name, global_name, username } = data.discord_user
  return {
    presence: data.discord_status,
    user: {
      name: display_name || global_name || username,
      avatar: `https://cdn.discordapp.com/avatars/${id}/${avatar}.webp?size=64`,
    },
    music: findMusic(data),
    other: findOther(data),
  }
}

const SLOTS = ['music', 'other'] as const

function connectStatus(onStatus: (s: Status) => void) {
  let socket: WebSocket | null = null
  let heartbeat = 0
  let retry = 0
  let attempts = 0
  let stopped = false
  let latest: Status | null = null
  const shown: Activities = { music: null, other: null }
  const settle = { music: 0, other: 0 }

  function publish() {
    if (latest) onStatus({ ...latest, ...shown })
  }

  function receive(status: Status) {
    latest = status
    for (const slot of SLOTS) {
      if (status[slot] || !shown[slot]) {
        clearTimeout(settle[slot])
        settle[slot] = 0
        shown[slot] = status[slot]
      } else {
        settle[slot] ||= window.setTimeout(() => {
          settle[slot] = 0
          shown[slot] = null
          publish()
        }, SETTLE_MS)
      }
    }
    publish()
  }

  function connect() {
    socket = new WebSocket(SOCKET_URL)
    socket.onmessage = (event) => {
      if (stopped) return
      const message = JSON.parse(event.data)
      if (message.op === 1) {
        socket?.send(
          JSON.stringify({ op: 2, d: { subscribe_to_id: DISCORD_USER_ID } }),
        )
        clearInterval(heartbeat)
        heartbeat = window.setInterval(
          () => socket?.send(JSON.stringify({ op: 3 })),
          message.d.heartbeat_interval,
        )
      } else if (message.op === 0 && message.d?.discord_status) {
        attempts = 0
        receive(toStatus(message.d))
      }
    }
    socket.onclose = () => {
      clearInterval(heartbeat)
      if (stopped) return
      retry = window.setTimeout(
        connect,
        Math.min(60000, 2000 * 2 ** attempts++),
      )
    }
  }

  connect()
  return () => {
    stopped = true
    for (const slot of SLOTS) clearTimeout(settle[slot])
    clearInterval(heartbeat)
    clearTimeout(retry)
    socket?.close()
  }
}

const listeners = new Set<(s: Status) => void>()
let lastStatus: Status | null = null
let disconnect: (() => void) | null = null

export function watchStatus(onStatus: (s: Status) => void) {
  listeners.add(onStatus)
  if (lastStatus) onStatus(lastStatus)
  disconnect ??= connectStatus((status) => {
    lastStatus = status
    for (const listener of listeners) listener(status)
  })
  return () => {
    listeners.delete(onStatus)
    if (listeners.size) return
    disconnect?.()
    disconnect = null
    lastStatus = null
  }
}
