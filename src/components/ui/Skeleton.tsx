export function SkeletonLine({ className = 'h-3 w-24' }: { className?: string }) {
  return <div aria-hidden="true" className={`flectos-skeleton rounded-md ${className}`} />
}

export function SkeletonCircle({ className = 'w-10 h-10' }: { className?: string }) {
  return <div aria-hidden="true" className={`flectos-skeleton rounded-full shrink-0 ${className}`} />
}

const CONVERSATION_TITLE_WIDTHS = ['w-28', 'w-36', 'w-24', 'w-32', 'w-28', 'w-40']
const CONVERSATION_PREVIEW_WIDTHS = ['w-44', 'w-36', 'w-48', 'w-32', 'w-40', 'w-44']

export function ConversationSkeletonList({ count = 6 }: { count?: number }) {
  return (
    <div aria-hidden="true" className="divide-y divide-gray-100/70 dark:divide-amoled-border/60">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3">
          <SkeletonCircle className="w-11 h-11" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <SkeletonLine className={`h-3.5 ${CONVERSATION_TITLE_WIDTHS[i % CONVERSATION_TITLE_WIDTHS.length]}`} />
              <SkeletonLine className="h-2.5 w-10 shrink-0" />
            </div>
            <SkeletonLine className={`h-3 ${CONVERSATION_PREVIEW_WIDTHS[i % CONVERSATION_PREVIEW_WIDTHS.length]}`} />
          </div>
        </div>
      ))}
    </div>
  )
}

const MESSAGE_BUBBLE_SPECS = [
  { own: false, width: 'w-48', height: 'h-11' },
  { own: true, width: 'w-56', height: 'h-14' },
  { own: false, width: 'w-36', height: 'h-10' },
  { own: false, width: 'w-60', height: 'h-12' },
  { own: true, width: 'w-40', height: 'h-10' },
]

export function MessageSkeletonList({ count = 5 }: { count?: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col justify-end gap-3 py-4 h-full">
      {Array.from({ length: count }, (_, i) => {
        const spec = MESSAGE_BUBBLE_SPECS[i % MESSAGE_BUBBLE_SPECS.length]
        return (
          <div key={i} className={`flex ${spec.own ? 'justify-end' : 'justify-start'}`}>
            <div
              className={`flectos-skeleton ${spec.width} ${spec.height} max-w-[75%] rounded-2xl ${
                spec.own ? 'rounded-br-sm' : 'rounded-bl-sm'
              }`}
            />
          </div>
        )
      })}
    </div>
  )
}

export function DriveSkeletonGrid({ count = 6 }: { count?: number }) {
  return (
    <div aria-hidden="true" className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          className="rounded-2xl border border-obsidian-line/70 dark:border-amoled-border bg-white dark:bg-amoled-surface p-3 space-y-3"
        >
          <div className="flectos-skeleton w-full aspect-[4/3] rounded-xl" />
          <div className="space-y-1.5">
            <SkeletonLine className={`h-3.5 ${i % 2 === 0 ? 'w-3/4' : 'w-2/3'}`} />
            <SkeletonLine className="h-2.5 w-1/3" />
          </div>
        </div>
      ))}
    </div>
  )
}
